import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { connectScanUploadFiles } from '../src/fileBridge';
import type {
    QrCodeGeneratorCore,
    QrCodeGeneratorState,
    ScanUploadEventMap,
    ScanUploadEventName,
    UploadedFile
} from '../src/index';
import { flushMicrotasks, uploadFile } from './helpers';

const FILE_URL = 'https://hub.scanupload.test/files/f1';

class FakeCore {
    state: QrCodeGeneratorState = {
        loading: false,
        isConnected: true,
        retry: false,
        retryReason: null,
        deviceLoginUrl: '',
        uploadedFiles: [],
        expiresAt: null,
        secondsRemaining: null,
        errorCode: null,
        sessionId: 'session-1'
    };
    private readonly listeners = new Set<() => void>();
    private readonly eventListeners = new Map<ScanUploadEventName, Set<(event: never) => void>>();

    getState(): QrCodeGeneratorState {
        return this.state;
    }

    subscribe(listener: () => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    on<K extends ScanUploadEventName>(name: K, listener: (event: ScanUploadEventMap[K]) => void): () => void {
        let set = this.eventListeners.get(name);
        if (!set) {
            set = new Set();
            this.eventListeners.set(name, set);
        }
        const stored = listener as unknown as (event: never) => void;
        set.add(stored);
        return () => set.delete(stored);
    }

    setFiles(files: UploadedFile[]): void {
        const previous = this.state.uploadedFiles;
        this.state = { ...this.state, uploadedFiles: files };

        const previousIds = new Set(previous.map((f) => f.id));
        for (const file of files) {
            if (!previousIds.has(file.id)) this.emit('file-added', { file, origin: 'live' });
        }
        if (previous.length > 0 && files.length === 0) {
            this.emit('files-cleared', { files: previous });
        } else if (files.length > 0) {
            const currentIds = new Set(files.map((f) => f.id));
            for (const file of previous) {
                if (!currentIds.has(file.id)) this.emit('file-removed', { file });
            }
        }
        for (const listener of [...this.listeners]) listener();
    }

    private emit<K extends ScanUploadEventName>(name: K, event: ScanUploadEventMap[K]): void {
        for (const listener of [...(this.eventListeners.get(name) ?? [])]) {
            (listener as (event: ScanUploadEventMap[K]) => void)(event);
        }
    }
}

function okFileResponse(body = 'hello'): Response {
    const blob = new Blob([body], { type: 'image/jpeg' });
    return {
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? 'image/jpeg' : null) },
        blob: async () => blob,
        text: async () => body,
        json: async () => ({})
    } as unknown as Response;
}

function notFoundResponse(): Response {
    return {
        ok: false,
        status: 404,
        statusText: 'Not Found',
        headers: { get: () => null },
        blob: async () => new Blob([]),
        text: async () => 'not found',
        json: async () => ({})
    } as unknown as Response;
}

function installDownloadFetch(handler: () => Response | Promise<Response>) {
    const fetchMock = vi.fn(async () => handler());
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
}

describe('connectScanUploadFiles waiting state (W-7)', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
        vi.spyOn(console, 'log').mockImplementation(() => undefined);
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    function setup() {
        const fakeCore = new FakeCore();
        const core = fakeCore as unknown as QrCodeGeneratorCore;
        const add = vi.fn((_data: File | Blob, source: UploadedFile) => `target-${source.id}`);
        const onError = vi.fn();
        const bridge = connectScanUploadFiles({ core, sink: { add }, onError });
        return { fakeCore, bridge, add, onError };
    }

    it('26. delivers a file announced at the start of a 60-second upload once, without onError', async () => {
        let serverReady = false;
        const fetchMock = installDownloadFetch(() => (serverReady ? okFileResponse() : notFoundResponse()));
        const { fakeCore, bridge, add, onError } = setup();

        const fileAt = (progress: number) =>
            uploadFile({ id: 'f1', progress, status: progress >= 100 ? 'success' : 'uploading', url: FILE_URL });
        fakeCore.setFiles([fileAt(0)]);
        await flushMicrotasks(20);
        expect(fetchMock).toHaveBeenCalledTimes(1);

        // Progress ticks while the six initial attempts are running (until
        // about 11.5 s) and while the file waits.
        await vi.advanceTimersByTimeAsync(5000);
        await flushMicrotasks();
        fakeCore.setFiles([fileAt(10)]);
        await vi.advanceTimersByTimeAsync(5000);
        await flushMicrotasks();
        fakeCore.setFiles([fileAt(20)]);

        await vi.advanceTimersByTimeAsync(2000);
        await flushMicrotasks(20);
        expect(fetchMock).toHaveBeenCalledTimes(6);
        expect(onError).not.toHaveBeenCalled();

        // Progress changes keep the waiting file alive without re-downloading.
        await vi.advanceTimersByTimeAsync(3000);
        fakeCore.setFiles([fileAt(30)]);
        await vi.advanceTimersByTimeAsync(15000);
        fakeCore.setFiles([fileAt(60)]);
        await vi.advanceTimersByTimeAsync(25000);
        fakeCore.setFiles([fileAt(99)]);
        await flushMicrotasks();
        expect(fetchMock).toHaveBeenCalledTimes(6);
        expect(onError).not.toHaveBeenCalled();

        serverReady = true;
        await vi.advanceTimersByTimeAsync(5000);
        fakeCore.setFiles([fileAt(100)]);
        await flushMicrotasks(30);
        await vi.advanceTimersByTimeAsync(0);
        await flushMicrotasks(30);

        expect(add).toHaveBeenCalledTimes(1);
        expect(bridge.forwarded.get('f1')).toBe('target-f1');
        expect(onError).not.toHaveBeenCalled();
        bridge.disconnect();
    });

    it('27. fails a stalled waiting file after 60 seconds once, and retryFailed() then works', async () => {
        let serverReady = false;
        const fetchMock = installDownloadFetch(() => (serverReady ? okFileResponse() : notFoundResponse()));
        const { fakeCore, bridge, add, onError } = setup();

        fakeCore.setFiles([
            uploadFile({ id: 'f1', progress: 10, status: 'uploading', url: FILE_URL })
        ]);
        await flushMicrotasks(20);

        // Exhaust the six initial attempts; the file enters the waiting state
        // at 11.5 s.
        await vi.advanceTimersByTimeAsync(11500);
        await flushMicrotasks(20);
        expect(fetchMock).toHaveBeenCalledTimes(6);
        expect(onError).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(59999);
        await flushMicrotasks();
        expect(onError).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(1);
        await flushMicrotasks();
        expect(onError).toHaveBeenCalledTimes(1);
        expect((onError.mock.calls[0][0] as { status?: number }).status).toBe(404);

        serverReady = true;
        bridge.retryFailed();
        await flushMicrotasks(30);
        await vi.advanceTimersByTimeAsync(0);
        await flushMicrotasks(30);

        expect(add).toHaveBeenCalledTimes(1);
        expect(bridge.forwarded.get('f1')).toBe('target-f1');
        expect(onError).toHaveBeenCalledTimes(1);
        bridge.disconnect();
    });

    it('28. downloads a file with progress below 100 that is already stored at once', async () => {
        const fetchMock = installDownloadFetch(() => okFileResponse());
        const { fakeCore, bridge, add, onError } = setup();

        fakeCore.setFiles([
            uploadFile({ id: 'f1', progress: 40, status: 'uploading', url: FILE_URL })
        ]);
        await flushMicrotasks(30);
        await vi.advanceTimersByTimeAsync(0);
        await flushMicrotasks(30);

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(add).toHaveBeenCalledTimes(1);
        expect(bridge.forwarded.get('f1')).toBe('target-f1');
        expect(onError).not.toHaveBeenCalled();
        bridge.disconnect();
    });

    it('29. fails a 100% file that keeps answering 404 after six attempts', async () => {
        const fetchMock = installDownloadFetch(() => notFoundResponse());
        const { fakeCore, bridge, add, onError } = setup();

        fakeCore.setFiles([
            uploadFile({ id: 'f1', progress: 100, status: 'success', url: FILE_URL })
        ]);
        await flushMicrotasks(20);

        await vi.advanceTimersByTimeAsync(11500);
        await flushMicrotasks(20);

        expect(fetchMock).toHaveBeenCalledTimes(6);
        expect(onError).toHaveBeenCalledTimes(1);
        expect((onError.mock.calls[0][0] as { status?: number }).status).toBe(404);
        expect(add).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(90000);
        await flushMicrotasks();
        expect(fetchMock).toHaveBeenCalledTimes(6);
        expect(onError).toHaveBeenCalledTimes(1);
        bridge.disconnect();
    });

    it('30a. does not download a waiting file that was removed', async () => {
        const fetchMock = installDownloadFetch(() => notFoundResponse());
        const { fakeCore, bridge, add, onError } = setup();

        fakeCore.setFiles([
            uploadFile({ id: 'f1', progress: 10, status: 'uploading', url: FILE_URL })
        ]);
        await vi.advanceTimersByTimeAsync(11500);
        await flushMicrotasks(20);
        expect(fetchMock).toHaveBeenCalledTimes(6);

        // Removing f1 while f2 stays emits file-removed (not files-cleared).
        const f2WithoutUrl = uploadFile({ id: 'f2', progress: 100 });
        delete f2WithoutUrl.url;
        fakeCore.setFiles([f2WithoutUrl]);
        await vi.advanceTimersByTimeAsync(90000);
        await flushMicrotasks(20);

        expect(fetchMock).toHaveBeenCalledTimes(6);
        expect(add).not.toHaveBeenCalled();
        expect(onError).not.toHaveBeenCalled();
        bridge.disconnect();
    });

    it('30b. does not download a waiting file after the list is cleared', async () => {
        const fetchMock = installDownloadFetch(() => notFoundResponse());
        const { fakeCore, bridge, add, onError } = setup();

        fakeCore.setFiles([
            uploadFile({ id: 'f1', progress: 10, status: 'uploading', url: FILE_URL })
        ]);
        await vi.advanceTimersByTimeAsync(11500);
        await flushMicrotasks(20);

        fakeCore.setFiles([]);
        await vi.advanceTimersByTimeAsync(90000);
        await flushMicrotasks(20);

        expect(fetchMock).toHaveBeenCalledTimes(6);
        expect(add).not.toHaveBeenCalled();
        expect(onError).not.toHaveBeenCalled();
        bridge.disconnect();
    });

    it('30c. does not download a waiting file after disconnect()', async () => {
        const fetchMock = installDownloadFetch(() => notFoundResponse());
        const { fakeCore, bridge, add, onError } = setup();

        fakeCore.setFiles([
            uploadFile({ id: 'f1', progress: 10, status: 'uploading', url: FILE_URL })
        ]);
        await vi.advanceTimersByTimeAsync(11500);
        await flushMicrotasks(20);

        bridge.disconnect();
        fakeCore.setFiles([
            uploadFile({ id: 'f1', progress: 100, status: 'success', url: FILE_URL })
        ]);
        await vi.advanceTimersByTimeAsync(90000);
        await flushMicrotasks(20);

        expect(fetchMock).toHaveBeenCalledTimes(6);
        expect(add).not.toHaveBeenCalled();
        expect(onError).not.toHaveBeenCalled();
    });
});
