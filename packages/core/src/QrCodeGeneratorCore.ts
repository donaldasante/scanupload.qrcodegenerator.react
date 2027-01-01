import { HubConnection, HubConnectionBuilder, HttpTransportType, LogLevel } from '@microsoft/signalr';
import { ApiError, NetworkError, postData } from './apiClient';
import { isNullOrEmpty } from './utilities';
import { StorageAdapter, browserStorageAdapter } from './storage';
import {
    QrCodeGeneratorState,
    ScanUploadCompletedBy,
    ScanUploadEventMap,
    ScanUploadEventListener,
    ScanUploadEventName,
    ScanUploadFileOrigin,
    ScanUploadRetryReason,
    ScanUploadUnsubscribe,
    SessionResponse,
    UploadedFile
} from './types';

const INITIAL_STATE: QrCodeGeneratorState = {
    loading: true,
    isConnected: false,
    retry: false,
    retryReason: null,
    deviceLoginUrl: '',
    uploadedFiles: [],
    expiresAt: null,
    secondsRemaining: null,
    errorCode: null,
    sessionId: null,
    completed: false,
    completedBy: null
};

/** How long a finished session waits for the server's final file list. */
const COMPLETION_SYNC_TIMEOUT_MS = 5000;
/**
 * How long a finished session stays open on the server after a new one starts.
 * Its download links stop working once it closes, and the page may still be
 * downloading the files.
 */
const COMPLETED_SESSION_RELEASE_DELAY_MS = 60000;

/** Wait before asking the server about a file whose progress reached 100%. */
const PROGRESS_WATCH_INITIAL_DELAY_MS = 2000;
/** Extra waits after each miss: 1s, 3s and 8s — four requests at most per id. */
const PROGRESS_WATCH_RETRY_DELAYS_MS = [1000, 3000, 8000];
const PROGRESS_WATCH_MAX_ATTEMPTS = 4;
/** Wait before re-checking finished files that were missing from a non-empty list. */
const REMOVAL_CHECK_DELAY_MS = 5000;

interface ProgressWatch {
    /** Sync requests sent for this file so far. */
    attempt: number;
    timer: ReturnType<typeof setTimeout> | null;
}

interface SyncRequest {
    /** Allow finished files missing from a second non-empty list to be removed. */
    removalCheck: boolean;
    /** The answer was discarded because the list was cleared mid-request. */
    epochRetry?: boolean;
}

/** Answer to the hub's `GetSessionState`. Older hubs do not have the method. */
interface HubSessionState {
    status: string;
    completedBy?: string | null;
}

function isHubSessionState(value: unknown): value is HubSessionState {
    return typeof value === 'object' && value !== null && typeof (value as { status?: unknown }).status === 'string';
}

function toCompletedBy(value: unknown): ScanUploadCompletedBy {
    return value === 'api' || value === 'expiry' ? value : 'user';
}

/** `false` while a file is still on its way from the phone. */
function isFileFinished(file: UploadedFile): boolean {
    return !(file.progress < 100) && file.status !== 'error';
}

function readProblemTitle(response: unknown): string | undefined {
    if (typeof response !== 'object' || response === null) return undefined;
    const title = (response as { title?: unknown }).title;
    return typeof title === 'string' && title.trim().length > 0 ? title.trim() : undefined;
}

function isNoHttpAnswerError(error: unknown): boolean {
    if (error instanceof NetworkError) return true;
    return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError';
}

export interface QrCodeGeneratorCoreOptions {
    /**
     * `POST <sessionUrl>` is invoked with no body. The browser's automatic
     * `Origin` header is what authenticates the request; the response carries
     * the `hubUrl` the SignalR client connects to directly.
     */
    sessionUrl: string;
    /**
     * Optional client identifier (a tenant / Keycloak `client_id`). When set,
     * it is sent in the JSON body of the session-create request as
     * `{ "clientId": "..." }` so the hub can scope audit, rate-limits, and
     * per-client rules. Has no effect on the SignalR WebSocket connection.
     */
    clientId?: string;
    /**
     * Optional storage adapter. Defaults to browser localStorage.
     * Supply a custom adapter for SSR, testing, or non-browser environments.
     */
    storage?: StorageAdapter;
    /**
     * When `true` (the default), the core will automatically create a
     * fresh session once the current session's TTL elapses, so the SignalR
     * channel is reconnected against a non-expired `sessionId`. This
     * prevents 403s from the hub's `FrontEndSessionAuthorizationHandler`
     * when a reconnect kicks in past the TTL.
     *
     * Set to `false` to fall back to the legacy behaviour: when the TTL
     * elapses, surface the retry overlay and wait for the user to click
     * Reload.
     */
    autoResession?: boolean;
}

export type QrCodeGeneratorCoreSetOptions = Partial<Pick<QrCodeGeneratorCoreOptions, 'sessionUrl' | 'clientId'>>;

export class QrCodeGeneratorCore {
    private _state: QrCodeGeneratorState = { ...INITIAL_STATE };
    private readonly _listeners = new Set<() => void>();
    /**
     * Typed lifecycle listeners. Every mutation of `uploadedFiles` is diffed in
     * `_setState`, so a subscriber sees the same events no matter which path
     * produced the change — a SignalR push, a reconnect resync, or a session
     * teardown.
     */
    private readonly _eventListeners = new Map<ScanUploadEventName, Set<(event: never) => void>>();
    /**
     * Origin for files added by the next `_setState` diff. A sync marks a
     * file `'live'` when its own progress watch is waiting for it; anything
     * else a sync discovers is `'restored'`.
     */
    private _pendingFileOrigins = new Map<string, ScanUploadFileOrigin>();
    private _session: SessionResponse | null = null;
    private _sessionPromise: Promise<void> | null = null;
    private _connection: HubConnection | null = null;
    private _abortController: AbortController | null = null;
    private _retryCount = 0;
    /** 1Hz tick that drives `state.secondsRemaining` from `state.expiresAt`. */
    private _countdownTimer: ReturnType<typeof setInterval> | null = null;
    private _countdownListenersAttached = false;
    /**
     * File ids removed during this session. A sync answer must not bring them
     * back; a fresh `FileAdded` for the id clears the mark.
     */
    private _removedFileIds = new Set<string>();
    /**
     * Incremented whenever the file list is emptied by `FilesCleared` or
     * `sessionReset`, so an in-flight sync answer is discarded and re-asked.
     */
    private _listEpoch = 0;
    private _queuedSync: SyncRequest | null = null;
    private _syncPromise: Promise<void> | null = null;
    /**
     * Finished local files that were missing from one non-empty server list,
     * mapped to the time each was first seen missing. A file is removed only
     * when a re-check sent at least REMOVAL_CHECK_DELAY_MS after that time
     * returns a non-empty list that still lacks it.
     */
    private _removalCandidates = new Map<string, number>();
    private _removalCheckTimer: ReturnType<typeof setTimeout> | null = null;
    /** Unknown ids whose live progress reached 100% before `FileAdded` arrived. */
    private _progressWatches = new Map<string, ProgressWatch>();
    /** Ids a progress watch was already started for, so repeated 100% events are ignored. */
    private _progressWatchedFileIds = new Set<string>();
    private readonly _onVisibilityChange = (): void => {
        if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
            this._syncCountdown();
        }
    };
    private readonly _onPageShow = (): void => {
        this._syncCountdown();
    };

    private readonly _storage: StorageAdapter;
    private sessionUrl: string;
    private clientId: string | undefined;
    private _hasStarted = false;
    private _disposed = false;
    private readonly _autoResession: boolean;
    private _autoResessionInFlight = false;
    /** A finished session whose `session-completed` event has not fired yet. */
    private _pendingCompletion: { sessionId: string; completedBy: ScanUploadCompletedBy } | null = null;
    /**
     * The hub answered `GetSessionState` for this session, so it also keeps the
     * files of a session that runs out of time. Older hubs delete them.
     */
    private _hubReportsCompletion = false;
    /**
     * Latch so the "hub returned http:// but page is https://" warning
     * fires at most once per core instance. The hub will keep returning
     * `http://` on every session create (until its `PublicBaseUrl` is
     * reconfigured), so without this latch the warning would repeat on
     * every retry / auto-resession — pure noise after the first alert.
     */
    private _hasWarnedHttpsUpgrade = false;

    constructor(options: QrCodeGeneratorCoreOptions) {
        this.sessionUrl = options.sessionUrl;
        this.clientId = options.clientId;
        this._storage = options.storage ?? browserStorageAdapter;
        this._autoResession = options.autoResession ?? true;
    }

    // ─── Public API ────────────────────────────────────────────────────────────

    getState(): QrCodeGeneratorState {
        return this._state;
    }

    subscribe(listener: () => void): () => void {
        this._listeners.add(listener);
        return () => this._listeners.delete(listener);
    }

    /**
     * Subscribes to a file lifecycle event. Returns the unsubscribe function.
     *
     * ```ts
     * const seen = new Set<string>();
     * const off = core.on('file-added', ({ file }) => {
     *     if (seen.has(file.id)) return;
     *     seen.add(file.id);
     *     console.log(file.name);
     * });
     * ```
     */
    on<K extends ScanUploadEventName>(name: K, listener: ScanUploadEventListener<K>): ScanUploadUnsubscribe {
        let listeners = this._eventListeners.get(name);
        if (!listeners) {
            listeners = new Set();
            this._eventListeners.set(name, listeners);
        }

        const stored = listener as unknown as (event: never) => void;
        listeners.add(stored);
        return () => {
            listeners.delete(stored);
        };
    }

    /** Removes a listener previously registered with `on`. */
    off<K extends ScanUploadEventName>(name: K, listener: ScanUploadEventListener<K>): void {
        this._eventListeners.get(name)?.delete(listener as unknown as (event: never) => void);
    }

    async start(): Promise<void> {
        // Framework development modes can dispose and immediately remount the
        // same core instance. Clear the latch so its countdown is active again.
        this._disposed = false;
        this._hasStarted = true;
        if (isNullOrEmpty(this.sessionUrl)) return;

        this._abortController = new AbortController();
        const signal = this._abortController.signal;

        // A remount after the session finished: keep showing the result
        // instead of reconnecting or silently starting another session.
        if (this._state.completed) return;

        const hubUrl = await this._getHubUrlAsync();
        if (signal.aborted) return;

        // `dispose()` stops the timer to avoid retaining an unmounted widget.
        // Resume it from the absolute expiry when the cached session is reused
        // during a remount instead of fetching a new one.
        if (this._session && this._state.expiresAt && !this._countdownTimer) {
            this._startCountdown((this._state.expiresAt - Date.now()) / 1000);
        }

        const connection = await this._createHubConnectionAsync(hubUrl);
        if (!connection) {
            // Session creation failures already set `retry` and its reason.
            if (!this._state.retry) {
                this._setState({
                    isConnected: false,
                    loading: false,
                    retry: true,
                    retryReason: this._state.retryReason ?? 'connection'
                });
            }
            return;
        }

        try {
            await connection.start();

            if (signal.aborted) {
                await connection.stop();
                return;
            }

            this._connection = connection;
            this._setState({ isConnected: true, loading: false, retry: false, retryReason: null });
            console.log('SignalR Connected successfully');
            // A first connection (including one that reuses a cached session
            // on remount) can miss files already stored on the server. Do not
            // await the sync: a stalled file request must not hold up start.
            void this._syncSessionFiles();
            void this._checkSessionState();
        } catch (err) {
            if (!signal.aborted) {
                console.error(err);
                this._setState({ isConnected: false, loading: false, retry: true, retryReason: 'connection' });
            }
        }
    }

    dispose(): void {
        this._disposed = true;
        this._stopCountdown();
        this._clearSyncTracking();
        this._abortController?.abort();
        this._abortController = null;

        // Intentionally preserve `_session` so that a remount (e.g. React Strict
        // Mode's dev-only double-invoke of effects) can reuse the existing session
        // instead of issuing a second session request. Use `retrySession()` to
        // explicitly obtain a fresh session.
        if (this._connection) {
            this._connection.stop().catch(console.error);
            this._connection = null;
        }
    }

    async retrySession(): Promise<void> {
        // Aborted by `dispose()`, so a retry that is still running does not
        // open a connection for an unmounted widget.
        const signal = this._abortController?.signal;

        // Set loading *before* the teardown so the loading overlay covers
        // the QR area immediately — no flash of an empty/old QR code.
        this._setState({ loading: true, retry: false, retryReason: null, deviceLoginUrl: '' });
        await this._deleteCurrentSession({ keepLoading: true });

        if (signal?.aborted) return;

        const connection = await this._getData();
        if (signal?.aborted) return;
        if (!connection) {
            // `_handleSessionCreateError` already set the reason when the
            // session request failed; do not overwrite it.
            this._setState({
                isConnected: false,
                loading: false,
                retry: true,
                retryReason: this._state.retryReason ?? 'connection'
            });
            return;
        }

        try {
            await connection.start();
            if (signal?.aborted) {
                await connection.stop();
                return;
            }
            this._connection = connection;
            this._setState({ isConnected: true, loading: false, retry: false, retryReason: null });
            // Do not await the sync here: expiring with `autoResession` must
            // not be blocked by a file request that never answers.
            void this._syncSessionFiles();
            void this._checkSessionState();
        } catch (err) {
            if (signal?.aborted) return;
            console.error(err);
            this._setState({ isConnected: false, loading: false, retry: true, retryReason: 'connection' });
        }
    }

    async setOptions(options: QrCodeGeneratorCoreSetOptions): Promise<void> {
        const sessionUrl = options.sessionUrl ?? this.sessionUrl;
        const clientId = options.clientId ?? this.clientId;

        const didChange = sessionUrl !== this.sessionUrl || clientId !== this.clientId;
        if (!didChange) return;

        this.sessionUrl = sessionUrl;
        this.clientId = clientId;

        if (!this._hasStarted) return;

        this._setState({ loading: true, retry: false, retryReason: null });
        await this.retrySession();
    }

    // ─── Private helpers ────────────────────────────────────────────────────────

    private _setState(partial: Partial<QrCodeGeneratorState>): void {
        const previousFiles = this._state.uploadedFiles;
        const wasCompleted = this._state.completed === true;
        this._state = { ...this._state, ...partial };
        // A new session replaces a finished one. The finished files were
        // delivered, so emptying the list is not a removal.
        const replacesCompleted = wasCompleted && !this._state.completed;

        // Events are emitted before the generic listeners so a subscriber that
        // reacts to both sees a consistent order: the specific event first
        // (carrying the origin), then the coarse "something changed" signal.
        // The order matters to `connectScanUploadFiles`, which records a file's
        // origin on `file-added` and then sweeps on the state change — reversed,
        // it would queue a restored file as live.
        this._emitFileEvents(previousFiles, replacesCompleted);
        this._listeners.forEach((l) => l());
    }

    /**
     * Diffs the previous and current file lists into lifecycle events.
     *
     * Centralising this here — rather than emitting from each SignalR handler —
     * means a listener cannot miss a change because one code path forgot to
     * announce it. It also gives the hub's `FilesCleared`, `sessionReset`, the
     * teardown patch, and the reconnect resync identical semantics.
     */
    private _emitFileEvents(previousFiles: readonly UploadedFile[], replacesCompleted: boolean): void {
        const pendingOrigins = this._pendingFileOrigins;
        this._pendingFileOrigins = new Map();

        const currentFiles = this._state.uploadedFiles;
        // Reference equality is exact here: a patch that does not carry an
        // `uploadedFiles` array leaves the previous reference in place.
        if (currentFiles === previousFiles || this._eventListeners.size === 0) return;

        const previousIds = new Set(previousFiles.map((file) => file.id));
        for (const file of currentFiles) {
            if (!previousIds.has(file.id)) {
                // A live push is `live`; a sync marks each file it discovers
                // explicitly (`live` only when its own progress watch is
                // waiting, otherwise `restored`).
                const origin = pendingOrigins.get(file.id) ?? 'live';
                this._emitEvent('file-added', { file, origin });
            }
        }

        if (replacesCompleted) return;

        // Emptying the list is one occurrence, so it is reported as
        // `files-cleared` rather than as N separate `file-removed` events.
        if (previousFiles.length > 0 && currentFiles.length === 0) {
            this._emitEvent('files-cleared', { files: previousFiles });
            return;
        }

        if (currentFiles.length === 0) return;

        const currentIds = new Set(currentFiles.map((file) => file.id));
        for (const file of previousFiles) {
            if (!currentIds.has(file.id)) {
                this._emitEvent('file-removed', { file });
            }
        }
    }

    private _emitEvent<K extends ScanUploadEventName>(name: K, event: ScanUploadEventMap[K]): void {
        const listeners = this._eventListeners.get(name);
        if (!listeners) return;

        // Iterating the Set directly is safe: a listener that unsubscribes
        // itself is simply not visited again.
        for (const listener of listeners) {
            try {
                listener(event as never);
            } catch (error) {
                // One bad listener must not abort the state update that is
                // already applied.
                console.error(`[QrCodeGeneratorCore] A "${name}" listener threw:`, error);
            }
        }
    }

    private async _getSessionInformationAsync(): Promise<void> {
        // Already have a session AND it has not yet expired — nothing to fetch.
        // The TTL check defends against reusing a cached `_session` past its
        // `expiresAt`: even if `_deleteCurrentSession` was somehow skipped
        // (e.g. a non-standard code path), we never hand an expired
        // `sessionId` to the SignalR `negotiate` call.
        if (this._session && !this._isSessionExpired()) return;

        // The cached session has expired (for example a remount after
        // `dispose()`). Drop it before fetching, so a failed create cannot
        // fall back to connecting with the stale session and overwrite the
        // real failure reason.
        if (this._session) {
            this._session = null;
            this._stopCountdown();
            this._setState({ deviceLoginUrl: '', sessionId: null, expiresAt: null, secondsRemaining: null });
        }

        // A session request is already in flight (e.g. a remount fired `start()`
        // again before the first request resolved). Reuse it instead of issuing a
        // duplicate request.
        if (this._sessionPromise) {
            await this._sessionPromise;
            return;
        }

        this._sessionPromise = this._fetchSessionInformation();
        try {
            await this._sessionPromise;
        } finally {
            this._sessionPromise = null;
        }
    }

    private _isSessionExpired(): boolean {
        const expiresAt = this._state.expiresAt;
        return typeof expiresAt === 'number' && Date.now() >= expiresAt;
    }

    private async _fetchSessionInformation(): Promise<void> {
        this._setState({ loading: true, errorCode: null });
        try {
            // The session endpoint derives identity from the browser's
            // automatic `Origin` header — no auth token is required. When a
            // `clientId` is configured it is sent in the JSON body so the hub
            // can scope audit / rate-limits per tenant/Keycloak client.
            const body = this.clientId ? { clientId: this.clientId } : undefined;
            const response = await postData<SessionResponse>(this.sessionUrl, body, { timeout: 300000 });
            // Throws when the answer is not a session (for example an HTML
            // page sent with a 200), so it must run before anything is cached.
            const deviceLoginUrl = this._buildDeviceLoginUrl(response);
            this._session = response;
            this._setState({
                sessionId: response.sessionId,
                deviceLoginUrl,
                expiresAt: Date.now() + response.ttlSeconds * 1000,
                retry: false,
                retryReason: null
            });
            // `dispose()` ran while the request was in flight: keep the session
            // so a remount reuses it instead of taking another slot, but do not
            // start timers or page listeners for a widget nobody is showing.
            // `start()` resumes the countdown.
            if (!this._disposed) this._startCountdown(response.ttlSeconds);
        } catch (error) {
            if (this._disposed) return;
            console.error('Error fetching session information:', error);
            this._handleSessionCreateError(error);
        }
    }

    /**
     * Translate errors from the session-create endpoint into state updates the
     * UI can react to. The specific cause comes from the RFC 7807 `title`
     * rather than the status alone: 409 covers several different failures.
     */
    private _handleSessionCreateError(error: unknown): void {
        if (error instanceof ApiError) {
            this._setState({
                retry: true,
                loading: false,
                errorCode: error.status,
                retryReason: this._classifySessionCreateError(error)
            });
            return;
        }
        if (isNoHttpAnswerError(error)) {
            this._setState({ retry: true, loading: false, errorCode: null, retryReason: 'connection' });
            return;
        }
        // An HTTP answer arrived but could not be used (for example a 200
        // with an unreadable body): that is `unknown`, not a connection error.
        this._setState({ retry: true, loading: false, errorCode: null, retryReason: 'unknown' });
    }

    private _classifySessionCreateError(error: ApiError): ScanUploadRetryReason {
        const title = readProblemTitle(error.response);

        if (error.status === 429) return 'rate-limited';

        if (error.status === 409) {
            if (!title || title === 'UploadSession.TooManyActiveSessions') return 'too-many-sessions';
            if (title === 'UploadSession.DnsNotAllowed' || title === 'UploadSession.OriginSchemeNotAllowed') {
                return 'origin-not-allowed';
            }
            if (title === 'UploadSession.TenantNotActive') return 'unavailable';
            return 'unknown';
        }

        if (error.status === 400) {
            if (title === 'UploadSession.InvalidOrigin') return 'origin-not-allowed';
            if (title === 'UploadSession.MissingClientId') return 'unavailable';
            return 'unknown';
        }

        if (error.status === 404) {
            return title === 'UploadSession.TenantNotFound' ? 'unavailable' : 'unknown';
        }

        return 'unknown';
    }

    private async _getHubUrlAsync(): Promise<string> {
        await this._getSessionInformationAsync();
        return this._upgradeToHttpsIfPageSecure(this._session?.hubUrl ?? '');
    }

    /**
     * If the page is being served over HTTPS, upgrade any `http://` URL the
     * hub returns to `https://`. This works around a common deployment issue
     * where a TLS-terminating reverse proxy (Traefik, nginx, Cloudflare, etc.)
     * sits in front of the hub and the hub's configured `PublicBaseUrl` is
     * still `http://...`. Without this upgrade, browsers block the
     * downstream SignalR negotiate + WebSocket requests as mixed content.
     *
     * The upgrade only flips the scheme — the host, port, path, and query
     * are preserved verbatim. URLs that already use `https://` are
     * returned unchanged. URLs that use `wss://` / `ws://` are also
     * handled (WS upgrades have the same mixed-content restriction).
     *
     * No-op in non-browser environments (no `window.location`).
     */
    private _upgradeToHttpsIfPageSecure(url: string): string {
        if (!url) return url;
        if (typeof window === 'undefined' || !window.location) return url;

        const isPageSecure = window.location.protocol === 'https:';
        if (!isPageSecure) return url;

        try {
            const parsed = new URL(url);
            if (parsed.protocol === 'http:') {
                parsed.protocol = 'https:';
                if (!this._hasWarnedHttpsUpgrade) {
                    this._hasWarnedHttpsUpgrade = true;
                    console.warn(
                        '[QrCodeGeneratorCore] Hub URL was returned as http:// but the page is https://. ' +
                            'Auto-upgrading to https:// to avoid a mixed-content block. ' +
                            "For a permanent fix, set the hub's PublicBaseUrl (or ScanUploadAppSettings.PublicBaseUrl) to https://..."
                    );
                }
                return parsed.toString();
            }
            if (parsed.protocol === 'ws:') {
                parsed.protocol = 'wss:';
                if (!this._hasWarnedHttpsUpgrade) {
                    this._hasWarnedHttpsUpgrade = true;
                    console.warn(
                        '[QrCodeGeneratorCore] Hub URL was returned as ws:// but the page is https://. ' +
                            'Auto-upgrading to wss:// to avoid a mixed-content block.'
                    );
                }
                return parsed.toString();
            }
            return url;
        } catch {
            // Malformed URL — leave it alone and let the downstream fetch surface the real error.
            return url;
        }
    }

    private async _getData(): Promise<HubConnection | null | undefined> {
        const hub = await this._getHubUrlAsync();
        return this._createHubConnectionAsync(hub);
    }

    /**
     * @param options.setRetry  Flip `state.retry = true` as part of the
     *   teardown. Use this from terminal-state paths (TTL expiry,
     *   server-pushed disconnect) so the existing retry overlay surfaces.
     *   Manual `retrySession()` callers leave it `false` because they're
     *   about to start a fresh connection.
     *
     * Always `POST /disconnect` whenever there is a captured `sessionId`
     * (errors — 404 if the session is already gone, network blips, etc. —
     * are swallowed by `_notifyServerDisconnect` so the local teardown
     * is guaranteed to finish even when the hub is unreachable).
     *
     * We previously skipped the POST on the TTL-expiry and
     * `sessionDisconnected` paths on the assumption the hub had already
     * released the slot. In practice the server-side slot only clears when
     * the POST lands, so leaving it out meant sessions lingered server-
     * side until either a manual retry or an out-of-band cleanup ran.
     */
    private async _deleteCurrentSession(
        options: { setRetry?: boolean; keepLoading?: boolean; retryReason?: ScanUploadRetryReason } = {}
    ): Promise<void> {
        this._stopCountdown();
        // The user may start a new session before the finished one has
        // reported its files. Report them now: this is the last chance.
        this._emitCompletion();
        const wasCompleted = this._state.completed === true;
        this._clearSyncTracking();
        this._hubReportsCompletion = false;

        // Capture `sessionId` BEFORE we null `this._session` below. A second
        // concurrent `_deleteCurrentSession()` triggered by a user click or
        // a server-pushed `sessionDisconnected` will see `null` and skip
        // its own POST — keeping this duplicate-free.
        const sessionId = this._session?.sessionId;

        const patch: Partial<QrCodeGeneratorState> = {
            isConnected: false,
            deviceLoginUrl: '',
            uploadedFiles: [],
            expiresAt: null,
            secondsRemaining: null,
            sessionId: null,
            completed: false,
            completedBy: null
        };
        if (!options.keepLoading) {
            patch.loading = false;
            patch.retry = options.setRetry ?? false;
            patch.retryReason = patch.retry ? (options.retryReason ?? 'unknown') : null;
        }

        this._setState(patch);

        this._session = null;
        this._sessionPromise = null;

        // Fire-and-forget: the disconnect POST is best-effort and must
        // never block the teardown. Waiting on it (especially in
        // `retrySession`) delays the new-session POST, leaving the
        // loading overlay up for seconds with no network activity.
        if (sessionId && wasCompleted) {
            setTimeout(() => void this._notifyServerDisconnect(sessionId), COMPLETED_SESSION_RELEASE_DELAY_MS);
        } else if (sessionId) {
            void this._notifyServerDisconnect(sessionId);
        }

        if (this._connection) {
            await this._connection.stop();
            this._connection = null;
        }
    }

    /**
     * `POST /api/v2/front-end/session/disconnect?session_id={sessionId}`
     * — a best-effort cancel that lets the hub release the session slot
     * before we tear down the SignalR channel. Errors are intentionally
     * swallowed so this never breaks the caller's teardown flow.
     */
    private async _notifyServerDisconnect(sessionId: string): Promise<void> {
        let url: URL;
        try {
            url = new URL(this.sessionUrl);
        } catch {
            // sessionUrl is malformed — skip silently rather than throw.
            return;
        }
        // Derive the disconnect endpoint from sessionUrl by trimming any
        // trailing slash and appending `/disconnect`. The sessionId is
        // carried only in the query string per the simplified hub spec.
        url.pathname = `${url.pathname.replace(/\/$/, '')}/disconnect`;
        url.searchParams.set('session_id', sessionId);

        try {
            await postData(url.toString(), undefined, { timeout: 30000 });
        } catch (err) {
            console.warn('Disconnect notification failed (continuing local teardown):', err);
        }
    }

    /**
     * Start (or restart) the 1Hz countdown timer that drives
     * `state.secondsRemaining`. Callers pass the `ttlSeconds` returned by the
     * session endpoint.
     *
     * When the timer hits 0 the cached `sessionId` is past its TTL — the
     * hub's `FrontEndSessionAuthorizationHandler` will reject any subsequent
     * SignalR negotiate with 403 if we keep using it. To avoid that, the
     * timer calls `retrySession()` automatically: it tears down the dead
     * SignalR channel, POSTs `/disconnect` so the server-side slot
     * releases, then creates a fresh session and reconnects.
     *
     * A single-flight guard (`_autoResessionInFlight`) keeps a simultaneous
     * manual `retrySession()` call (e.g. the user clicking Reload at the
     * same moment) from issuing two parallel creates.
     *
     * If `autoResession` is disabled on the options, the timer falls back
     * to the old behaviour: tear down, surface the retry overlay, and wait
     * for the user to click Reload.
     */
    private _startCountdown(ttlSeconds: number): void {
        this._stopCountdown();
        // `expiresAt` is already set when the countdown restarts on remount;
        // only fall back to the ttl when it is missing.
        const expiresAt =
            typeof this._state.expiresAt === 'number'
                ? this._state.expiresAt
                : Date.now() + Math.max(0, ttlSeconds) * 1000;
        this._setState({ secondsRemaining: Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000)) });
        this._attachCountdownListeners();
        this._countdownTimer = setInterval(() => this._syncCountdown(), 1000);
    }

    /** Recomputes the remaining time from the absolute expiry. */
    private _syncCountdown(): void {
        if (this._countdownTimer === null) return;

        const expiresAt = this._state.expiresAt;
        if (typeof expiresAt !== 'number') return;

        // Always measure against `Date.now()`: browsers throttle timers in
        // background tabs and stop them while the computer sleeps, and
        // `performance.now()` can stop during sleep too.
        const remaining = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
        if (remaining > 0) {
            if (this._state.secondsRemaining !== remaining) {
                this._setState({ secondsRemaining: remaining });
            }
            return;
        }

        this._handleCountdownExpired();
    }

    /** The single place that reacts to zero remaining time. */
    private _handleCountdownExpired(): void {
        this._stopCountdown();
        if (this._state.secondsRemaining !== 0) {
            this._setState({ secondsRemaining: 0 });
        }

        if (this._disposed) return;

        // A session that runs out of time with files in it is finished, not
        // lost: the hub keeps the files. Sessions without files, and older
        // hubs, keep the behaviour below.
        if (this._session && this._hubReportsCompletion && this._state.uploadedFiles.some(isFileFinished)) {
            void this._completeSession(this._session.sessionId, 'expiry');
            return;
        }

        if (!this._autoResession) {
            // Legacy behaviour: surface the retry overlay and wait for
            // the user to click Reload. The cached `_session` is
            // cleared inside `_deleteCurrentSession`.
            void this._deleteCurrentSession({ setRetry: true, retryReason: 'expired' });
            return;
        }

        // Auto-resession: tear down the dead SignalR channel, POST
        // `/disconnect` so the server-side slot releases, then POST
        // `/session` for a fresh session and reconnect.
        //
        // `_deleteCurrentSession` clears `_session` synchronously, so a
        // concurrent manual `retrySession()` will see `null` and skip
        // its own duplicate POST. The single-flight guard below
        // additionally prevents a race where the timer fires *and* the
        // user clicks Reload in the same tick.
        this._startAutoResession();
    }

    private _startAutoResession(): void {
        if (this._autoResessionInFlight) return;
        this._autoResessionInFlight = true;
        void (async () => {
            try {
                await this._deleteCurrentSession({ keepLoading: true });
                if (this._disposed) return;
                await this.retrySession();
            } finally {
                this._autoResessionInFlight = false;
            }
        })();
    }

    private _attachCountdownListeners(): void {
        if (this._countdownListenersAttached) return;

        if (typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', this._onVisibilityChange);
            this._countdownListenersAttached = true;
        }
        if (typeof window !== 'undefined') {
            window.addEventListener('pageshow', this._onPageShow);
            this._countdownListenersAttached = true;
        }
    }

    private _stopCountdown(): void {
        if (this._countdownTimer) {
            clearInterval(this._countdownTimer);
            this._countdownTimer = null;
        }
        if (this._countdownListenersAttached) {
            if (typeof document !== 'undefined') {
                document.removeEventListener('visibilitychange', this._onVisibilityChange);
            }
            if (typeof window !== 'undefined') {
                window.removeEventListener('pageshow', this._onPageShow);
            }
            this._countdownListenersAttached = false;
        }
    }

    private _buildDeviceLoginUrl(response: SessionResponse): string {
        return new URL(response.deviceLoginUrl).toString();
    }

    private async _createHubConnectionAsync(hubUrl: string): Promise<HubConnection | undefined> {
        if (!hubUrl || hubUrl.trim().length === 0) {
            console.log('Hub URL is empty, cannot create connection.');
            return undefined;
        }

        // Upgrade any `http://` (or `ws://`) the hub returned to `https://`
        // (or `wss://`) when the hosting page is HTTPS. Without this, a hub
        // sitting behind a TLS-terminating proxy that returns plain `http://`
        // URLs would have its SignalR negotiate + WebSocket requests blocked
        // by the browser as mixed content. `_getHubUrlAsync` already does
        // this for the live `hubUrl`, but this entry point is also called
        // from retry paths where the upgrade may not have run.
        hubUrl = this._upgradeToHttpsIfPageSecure(hubUrl);

        let connection: HubConnection | undefined;
        try {
            connection = new HubConnectionBuilder()
                .withUrl(hubUrl, {
                    withCredentials: false,
                    // WebSockets first, LongPolling as fallback. The previous
                    // code used `transport: 1` (WebSockets only), which means
                    // a transient WS failure surfaces as a hard error rather
                    // than falling back to negotiate-over-HTTP. The hub
                    // exposes both transports; allowing the fallback keeps
                    // the connection alive when the WS upgrade is blocked
                    // by a proxy.
                    transport: HttpTransportType.WebSockets | HttpTransportType.LongPolling,
                    // Negotiation must run so the hub can validate the
                    // `Origin` header against `session.Dns` in
                    // `FrontEndSessionAuthorizationHandler`. The browser
                    // automatically sets `Origin` on cross-origin requests,
                    // which is what the hub relies on for auth.
                    skipNegotiation: false
                })
                .configureLogging(LogLevel.Information)
                .withAutomaticReconnect({
                    nextRetryDelayInMilliseconds: (retryContext) => Math.min(16000, Math.pow(2, retryContext.previousRetryCount) * 1000)
                })
                .build();

            connection.on('FileAdded', (message: UploadedFile) => {
                // A re-add of a previously removed id makes it live again.
                this._removedFileIds.delete(message.id);
                this._removalCandidates.delete(message.id);
                this._progressWatchedFileIds.delete(message.id);
                this._clearProgressWatch(message.id);

                const current = this._state.uploadedFiles;
                if (current.some((f) => f.id === message.id)) return;
                this._setState({ uploadedFiles: [...current, message] });
            });

            connection.on('FileRemoved', (message: UploadedFile) => {
                if (this._state.completed) return;

                // Remember the removal so a sync answer built before this
                // event cannot bring the file back.
                this._removedFileIds.add(message.id);
                this._removalCandidates.delete(message.id);
                this._clearProgressWatch(message.id);

                const current = this._state.uploadedFiles;
                if (!current.some((f) => f.id === message.id)) return;
                this._setState({
                    uploadedFiles: current.filter((f) => f.id !== message.id)
                });
            });

            connection.on('FileProgress', (fileId: string, progress: number) => {
                const current = this._state.uploadedFiles;
                if (current.some((f) => f.id === fileId)) {
                    this._setState({
                        uploadedFiles: current.map((file) => (file.id === fileId ? { ...file, progress } : file))
                    });
                    return;
                }

                // Below 100% an unknown id has no name or metadata to show;
                // wait for `FileAdded`. At 100% the announcement may have been
                // lost, so watch for the file and fetch it if it never lands.
                if (progress >= 100) {
                    this._watchUnknownFinishedFile(fileId);
                }
            });

            connection.on('fileSendImageResized', (fileId: string, thumbnailBase64: string) => {
                this._setState({
                    uploadedFiles: this._state.uploadedFiles.map((file) => (file.id === fileId ? { ...file, thumbnailBase64 } : file))
                });
            });

            connection.on('FilesCleared', () => {
                if (this._state.completed) return;
                this._handleListCleared();
            });

            connection.on('SessionCompleted', (sessionId: string, _completedAt: string, completedBy: string) => {
                if (this._connection && this._connection !== connection) return;
                void this._completeSession(sessionId, toCompletedBy(completedBy));
            });

            connection.on('sessionDisconnected', () => {
                // Expected after a finished session closes; its files stay.
                if (this._state.completed) return;

                // The hub has signalled that this session is gone. Tear
                // down the SignalR connection, POST `session/disconnect`
                // so the server-side slot releases (the same code path
                // as a manual retry), and surface the existing retry
                // overlay (Logo goes red, dead QR is replaced by
                // "Reload").
                void this._deleteCurrentSession({ setRetry: true, retryReason: 'ended' });
            });

            connection.on('sessionReset', () => {
                if (this._state.completed) return;
                this._handleListCleared();
            });

            connection.onreconnecting((error) => {
                console.log('Connection lost, attempting to reconnect...', error);
                if (this._retryCount >= 4) {
                    this._setState({ isConnected: false });
                } else {
                    this._retryCount += 1;
                }
                console.log('Retry count:', this._retryCount);
            });

            connection.onreconnected(async (connectionId) => {
                // A terminal session teardown may have stopped this connection
                // while SignalR was completing a reconnect. Do not let that
                // stale callback restore the green connected state.
                if (this._connection !== connection || !this._session) return;

                console.log('Connection re-established:', connectionId);
                // Mark connected before syncing so a slow or failed request
                // never leaves the widget showing "disconnected".
                this._setState({ isConnected: true, loading: false, retry: false, retryReason: null });
                this._retryCount = 0;
                if (this._state.completed) return;
                // Done may have been tapped while this client was offline.
                void this._checkSessionState();
                await this._syncSessionFiles();
            });

            connection.onclose((error) => {
                // Ignore the close event of a connection that a newer session
                // has already replaced.
                if (this._connection && this._connection !== connection) return;

                console.log('Connection closed', error);
                this._setState(this._state.completed ? { isConnected: false } : { isConnected: false, uploadedFiles: [] });
            });

            connection.serverTimeoutInMilliseconds = 60000;
            connection.keepAliveIntervalInMilliseconds = 15000;
        } catch (error) {
            console.error('SignalR Connection failed:', error);
            this._setState({ loading: false, retry: true, retryReason: 'connection' });
        }

        return connection;
    }

    // ─── Session completion ────────────────────────────────────────────────────

    /**
     * Asks the hub whether the session is already finished. SignalR does not
     * repeat messages missed while offline, so this runs after every connect
     * and reconnect.
     */
    private async _checkSessionState(): Promise<void> {
        const connection = this._connection;
        const session = this._session;
        if (!connection || !session) return;

        let answer: unknown;
        try {
            answer = await connection.invoke<unknown>('GetSessionState');
        } catch {
            // An older hub without the method, or a session that is already
            // gone. Both are handled by the existing disconnect paths.
            return;
        }

        if (this._disposed || this._connection !== connection || this._session !== session) return;
        if (!isHubSessionState(answer)) return;

        this._hubReportsCompletion = true;
        if (answer.status.toLowerCase() === 'completed') {
            await this._completeSession(session.sessionId, toCompletedBy(answer.completedBy));
        }
    }

    /**
     * Finishes the session: shows the result, collects the final file list,
     * reports it once, and closes the connection.
     */
    private async _completeSession(sessionId: string, completedBy: ScanUploadCompletedBy): Promise<void> {
        const session = this._session;
        if (!session || session.sessionId !== sessionId || this._state.completed) return;

        const pending = { sessionId, completedBy };
        this._pendingCompletion = pending;
        this._stopCountdown();
        this._setState({
            completed: true,
            completedBy,
            loading: false,
            retry: false,
            retryReason: null,
            deviceLoginUrl: '',
            expiresAt: null,
            secondsRemaining: null
        });

        await this._loadFinalFiles(pending);
        // A new session started meanwhile; it has already reported this one.
        if (this._pendingCompletion !== pending) return;

        this._emitCompletion();
        // A listener may have started a new session.
        if (this._session !== session) return;

        // Nothing more can arrive. Closing also stops SignalR from trying to
        // reconnect to a session that will expire.
        this._clearSyncTracking();
        const connection = this._connection;
        this._connection = null;
        if (connection) {
            this._setState({ isConnected: false });
            connection.stop().catch(console.error);
        }

        if (completedBy !== 'expiry') return;

        // Out of time on the server as well, so there is nothing to keep open.
        this._session = null;
        void this._notifyServerDisconnect(sessionId);
        if (this._autoResession && !this._disposed) this._startAutoResession();
    }

    /** Replaces the local list with the server's final one, when it answers in time. */
    private async _loadFinalFiles(pending: object): Promise<void> {
        const connection = this._connection;
        const session = this._session;
        let serverFiles: UploadedFile[] = [];
        if (connection && session) {
            let timer: ReturnType<typeof setTimeout> | undefined;
            try {
                const answer = await Promise.race([
                    connection.invoke<UploadedFile[]>('GetSessionFiles', session.sessionId),
                    new Promise<never>((_, reject) => {
                        timer = setTimeout(() => reject(new Error('Timed out')), COMPLETION_SYNC_TIMEOUT_MS);
                    })
                ]);
                serverFiles = answer ?? [];
            } catch (err) {
                // Expected when the session has expired: use what is known.
                console.warn('Could not load the final file list, using the files already received:', err);
            } finally {
                clearTimeout(timer);
            }
        }
        if (this._pendingCompletion !== pending) return;

        // A finished session always has files, so an empty answer is a failed
        // lookup and the local list is the better source.
        const serverIds = new Set(serverFiles.map((file) => file.id));
        if (serverIds.size > 0) {
            this._applyServerFiles(serverFiles, { removalCheck: false }, Date.now());
        }

        // Uploads that had not finished by now never will.
        const current = this._state.uploadedFiles;
        const final = current.filter((file) => (serverIds.size > 0 ? serverIds.has(file.id) : isFileFinished(file)));
        if (final.length !== current.length) this._setState({ uploadedFiles: final });
    }

    private _emitCompletion(): void {
        const pending = this._pendingCompletion;
        if (!pending) return;
        this._pendingCompletion = null;
        this._emitEvent('session-completed', {
            sessionId: pending.sessionId,
            files: this._state.uploadedFiles.filter(isFileFinished),
            completedBy: pending.completedBy
        });
    }

    // ─── Session file resync ───────────────────────────────────────────────────

    /**
     * Fetches the server's file list and merges it into the local one.
     *
     * Resyncs run one at a time; a request that arrives while one is running
     * queues a single extra run with its flags merged.
     */
    private _syncSessionFiles(options: { removalCheck?: boolean } = {}): Promise<void> {
        const request: SyncRequest = {
            removalCheck: Boolean(options.removalCheck)
        };

        if (this._syncPromise) {
            this._queueSync(request);
            return this._syncPromise;
        }

        const promise = this._runSyncQueue(request).finally(() => {
            // A teardown may have abandoned this promise for a new session.
            if (this._syncPromise === promise) this._syncPromise = null;
        });
        this._syncPromise = promise;
        return promise;
    }

    private _queueSync(request: SyncRequest): void {
        const queued = this._queuedSync;
        this._queuedSync = {
            removalCheck: (queued?.removalCheck ?? false) || request.removalCheck,
            epochRetry: (queued?.epochRetry ?? false) || Boolean(request.epochRetry)
        };
    }

    private async _runSyncQueue(first: SyncRequest): Promise<void> {
        let request: SyncRequest | null = first;
        while (request) {
            try {
                await this._runSync(request);
            } catch (err) {
                // Callers do not await the sync, so an error thrown by a
                // `subscribe` listener must not become an unhandled rejection
                // or stop a queued sync from running.
                console.error('Session file sync failed:', err);
            }
            request = this._queuedSync;
            this._queuedSync = null;
        }
    }

    private async _runSync(request: SyncRequest): Promise<void> {
        if (this._disposed) return;
        const connection = this._connection;
        const session = this._session;
        if (!connection || !session) return;

        const epochAtStart = this._listEpoch;
        const sentAt = Date.now();
        let files: UploadedFile[];
        try {
            files = (await connection.invoke<UploadedFile[]>('GetSessionFiles', session.sessionId)) ?? [];
        } catch (err) {
            // Keep the local list: an empty answer is indistinguishable from
            // a failed lookup, and a rejection leaves the files untouched.
            console.error('Failed to resync session files:', err);
            return;
        }

        // Ignore an answer for a connection or session that has since been
        // replaced (retrySession), or after dispose.
        if (this._disposed || this._connection !== connection || this._session !== session) return;

        if (this._listEpoch !== epochAtStart) {
            // FilesCleared or sessionReset arrived while the request ran.
            // Discard this answer and ask once more.
            if (!request.epochRetry) {
                this._queueSync({ ...request, removalCheck: false, epochRetry: true });
            }
            return;
        }

        this._applyServerFiles(files, request, sentAt);
    }

    private _applyServerFiles(serverFiles: readonly UploadedFile[], request: SyncRequest, sentAt: number): void {
        // Read the local list now, when the answer arrives — live events may
        // have changed it while the request was in flight.
        const now = Date.now();
        const local = this._state.uploadedFiles;
        const serverList = serverFiles.filter((file) => !this._removedFileIds.has(file.id));
        const serverMap = new Map(serverList.map((file) => [file.id, file]));
        const localIds = new Set(local.map((file) => file.id));

        const merged: UploadedFile[] = [];
        const appended: UploadedFile[] = [];

        for (const existing of local) {
            const serverFile = serverMap.get(existing.id);
            if (serverFile) {
                merged.push({
                    ...serverFile,
                    progress: 100,
                    status: 'success',
                    thumbnailBase64: existing.thumbnailBase64 ?? serverFile.thumbnailBase64
                });
                this._removalCandidates.delete(existing.id);
                continue;
            }

            // A file still uploading is never in the server list. Keep it
            // exactly as it is so its live progress can continue.
            if (existing.progress < 100) {
                merged.push(existing);
                continue;
            }

            // W-2: an empty answer can also mean the lookup failed, so it
            // never removes anything. A finished file missing from a non-empty
            // list is kept and re-checked after 5 seconds; only a second
            // non-empty list that still lacks it confirms the removal.
            //
            // Accepted limit: a deleted file that was the only one in the
            // session (or an unfinished file cancelled during a disconnect)
            // stays listed until the session ends, because neither is proven
            // removed. Showing a deleted file is less harmful than hiding a
            // real one.
            const firstMissingAt = this._removalCandidates.get(existing.id);
            if (serverList.length === 0) {
                this._removalCandidates.delete(existing.id);
            } else if (
                // Measured from when the request was sent: a slow answer
                // describes the server as it was then, not as it is now.
                request.removalCheck &&
                firstMissingAt !== undefined &&
                sentAt - firstMissingAt >= REMOVAL_CHECK_DELAY_MS
            ) {
                this._removalCandidates.delete(existing.id);
                continue;
            } else if (firstMissingAt === undefined) {
                this._removalCandidates.set(existing.id, now);
            }
            merged.push(existing);
        }

        for (const serverFile of serverList) {
            if (localIds.has(serverFile.id)) continue;
            // Keep the local file order and add new files at the end.
            appended.push({ ...serverFile, progress: 100, status: 'success' });
            this._removalCandidates.delete(serverFile.id);
        }

        const next = [...merged, ...appended];
        const changed =
            next.length !== local.length ||
            next.some((file, index) => file !== local[index]);

        if (changed) {
            // A file whose own live progress reached 100% is `live` while its
            // progress watch is still waiting; anything else a sync discovers
            // (including by a follow-up re-check) is `restored`.
            for (const file of appended) {
                this._pendingFileOrigins.set(
                    file.id,
                    this._progressWatches.has(file.id) ? 'live' : 'restored'
                );
            }
            this._setState({ uploadedFiles: next });
        }

        this._scheduleRemovalCheckIfNeeded();
    }

    private _scheduleRemovalCheckIfNeeded(): void {
        if (this._disposed || this._state.completed) return;
        if (this._removalCandidates.size === 0) {
            if (this._removalCheckTimer) {
                clearTimeout(this._removalCheckTimer);
                this._removalCheckTimer = null;
            }
            return;
        }
        if (this._removalCheckTimer) return;

        // Each file gets its own full wait: schedule for the earliest deadline.
        let earliestDueAt = Number.POSITIVE_INFINITY;
        for (const firstMissingAt of this._removalCandidates.values()) {
            earliestDueAt = Math.min(earliestDueAt, firstMissingAt + REMOVAL_CHECK_DELAY_MS);
        }
        const delay = Math.max(0, earliestDueAt - Date.now());
        this._removalCheckTimer = setTimeout(() => {
            this._removalCheckTimer = null;
            if (this._disposed) return;
            const now = Date.now();
            let hasDueCandidate = false;
            for (const firstMissingAt of this._removalCandidates.values()) {
                if (now - firstMissingAt >= REMOVAL_CHECK_DELAY_MS) {
                    hasDueCandidate = true;
                    break;
                }
            }
            if (hasDueCandidate) {
                void this._syncSessionFiles({ removalCheck: true });
            } else {
                // The due file was resolved; wait for the next candidate.
                this._scheduleRemovalCheckIfNeeded();
            }
        }, delay);
    }

    private _clearRemovalCheck(): void {
        if (this._removalCheckTimer) {
            clearTimeout(this._removalCheckTimer);
            this._removalCheckTimer = null;
        }
        this._removalCandidates.clear();
    }

    private _handleListCleared(): void {
        // Remember the cleared ids so an older in-flight answer cannot bring
        // them back, and bump the epoch so that answer is discarded anyway.
        for (const file of this._state.uploadedFiles) {
            this._removedFileIds.add(file.id);
        }
        this._listEpoch += 1;
        this._clearRemovalCheck();
        this._clearProgressWatches();
        this._setState({ uploadedFiles: [] });
    }

    private _watchUnknownFinishedFile(fileId: string): void {
        if (this._removedFileIds.has(fileId) || this._progressWatchedFileIds.has(fileId)) return;
        if (this._state.uploadedFiles.some((file) => file.id === fileId)) return;

        this._progressWatchedFileIds.add(fileId);
        const watch: ProgressWatch = { attempt: 0, timer: null };
        this._progressWatches.set(fileId, watch);
        watch.timer = setTimeout(() => this._onProgressWatchTimer(fileId), PROGRESS_WATCH_INITIAL_DELAY_MS);
    }

    private _onProgressWatchTimer(fileId: string): void {
        const watch = this._progressWatches.get(fileId);
        if (!watch) return;
        watch.timer = null;

        if (this._isFileKnownOrRemoved(fileId)) {
            this._progressWatches.delete(fileId);
            return;
        }

        watch.attempt += 1;
        void this._syncSessionFiles().then(() => {
            if (this._progressWatches.get(fileId) !== watch) return;
            if (this._isFileKnownOrRemoved(fileId) || watch.attempt >= PROGRESS_WATCH_MAX_ATTEMPTS) {
                this._progressWatches.delete(fileId);
                return;
            }

            const delay =
                PROGRESS_WATCH_RETRY_DELAYS_MS[watch.attempt - 1] ??
                PROGRESS_WATCH_RETRY_DELAYS_MS[PROGRESS_WATCH_RETRY_DELAYS_MS.length - 1];
            watch.timer = setTimeout(() => this._onProgressWatchTimer(fileId), delay);
        });
    }

    private _isFileKnownOrRemoved(fileId: string): boolean {
        return this._state.uploadedFiles.some((file) => file.id === fileId) || this._removedFileIds.has(fileId);
    }

    private _clearProgressWatch(fileId: string): void {
        const watch = this._progressWatches.get(fileId);
        if (!watch) return;
        if (watch.timer) clearTimeout(watch.timer);
        this._progressWatches.delete(fileId);
    }

    private _clearProgressWatches(): void {
        for (const watch of this._progressWatches.values()) {
            if (watch.timer) clearTimeout(watch.timer);
        }
        this._progressWatches.clear();
    }

    private _clearSyncTracking(): void {
        this._removedFileIds.clear();
        this._listEpoch = 0;
        this._queuedSync = null;
        // Abandon any in-flight request: its answer belongs to the previous
        // connection/session and is ignored by the identity checks, so a new
        // session must not wait behind it.
        this._syncPromise = null;
        this._pendingFileOrigins.clear();
        this._progressWatchedFileIds.clear();
        this._clearRemovalCheck();
        this._clearProgressWatches();
    }
}
