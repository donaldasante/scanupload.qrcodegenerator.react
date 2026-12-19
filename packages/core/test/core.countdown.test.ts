import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@microsoft/signalr', () => import('./fake-signalr'));

import { fakeSignalR } from './fake-signalr';
import { SESSION, createCore, deferred, flushMicrotasks, installFetchMock, jsonResponse, latestConnection } from './helpers';

function setVisibility(state: DocumentVisibilityState): void {
    Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
}

describe('session countdown (W-4)', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
        fakeSignalR.reset();
        installFetchMock();
        setVisibility('visible');
        vi.spyOn(console, 'log').mockImplementation(() => undefined);
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    async function startWithTtl(ttlSeconds: number, autoResession: boolean) {
        const fetchMock = installFetchMock(() => jsonResponse({ ...SESSION, ttlSeconds }));
        const core = createCore({ autoResession });
        await core.start();
        return { core, connection: latestConnection(), fetchMock };
    }

    it('17. ends the session on the first tick after the clock jumps past expiry', async () => {
        const { core, connection, fetchMock } = await startWithTtl(10, false);
        expect(core.getState().sessionId).toBe('session-1');
        const startedAt = Date.now();
        const sessionFetches = fetchMock.mock.calls.length;

        vi.setSystemTime(startedAt + 60_000);
        await vi.advanceTimersByTimeAsync(1000);
        await flushMicrotasks();

        expect(core.getState().retry).toBe(true);
        expect(core.getState().retryReason).toBe('expired');
        expect(core.getState().secondsRemaining).toBeNull();
        expect(core.getState().sessionId).toBeNull();
        expect(connection.stopCount).toBe(1);
        // No extra session was created for a non-auto-resession widget.
        expect(fetchMock.mock.calls.length).toBe(sessionFetches + 1); // only the disconnect POST
    });

    it('18a. ends an expired session on visibilitychange without waiting for a tick', async () => {
        const { core } = await startWithTtl(10, false);
        vi.setSystemTime(Date.now() + 60_000);

        document.dispatchEvent(new Event('visibilitychange'));
        await flushMicrotasks();

        expect(core.getState().retry).toBe(true);
        expect(core.getState().retryReason).toBe('expired');
        expect(core.getState().secondsRemaining).toBeNull();
        expect(core.getState().sessionId).toBeNull();
    });

    it('18b. ends an expired session on pageshow without waiting for a tick', async () => {
        const { core } = await startWithTtl(10, false);
        vi.setSystemTime(Date.now() + 60_000);

        window.dispatchEvent(new Event('pageshow'));
        await flushMicrotasks();

        expect(core.getState().retry).toBe(true);
        expect(core.getState().retryReason).toBe('expired');
        expect(core.getState().sessionId).toBeNull();
    });

    it('18c. ignores visibilitychange while the page is hidden', async () => {
        const { core } = await startWithTtl(10, false);
        setVisibility('hidden');
        vi.setSystemTime(Date.now() + 60_000);

        document.dispatchEvent(new Event('visibilitychange'));
        await flushMicrotasks();

        expect(core.getState().retry).toBe(false);
        expect(core.getState().sessionId).toBe('session-1');
    });

    it('19. a tick and visibilitychange together create only one new session', async () => {
        let sessionCreates = 0;
        installFetchMock(() => {
            sessionCreates += 1;
            return jsonResponse({ ...SESSION, sessionId: `session-${sessionCreates}`, ttlSeconds: 10 });
        });
        const core = createCore({ autoResession: true });
        await core.start();
        expect(sessionCreates).toBe(1);
        expect(core.getState().sessionId).toBe('session-1');

        vi.setSystemTime(Date.now() + 60_000);
        document.dispatchEvent(new Event('visibilitychange'));
        await vi.advanceTimersByTimeAsync(1000);
        await flushMicrotasks(40);

        expect(sessionCreates).toBe(2);
        expect(core.getState().sessionId).toBe('session-2');
        expect(core.getState().retry).toBe(false);
        expect(core.getState().retryReason).toBeNull();
        expect(core.getState().isConnected).toBe(true);
    });

    it('19b. a tick followed by visibilitychange also creates only one new session', async () => {
        let sessionCreates = 0;
        installFetchMock(() => {
            sessionCreates += 1;
            return jsonResponse({ ...SESSION, sessionId: `session-${sessionCreates}`, ttlSeconds: 10 });
        });
        const core = createCore({ autoResession: true });
        await core.start();

        vi.setSystemTime(Date.now() + 60_000);
        await vi.advanceTimersByTimeAsync(1000);
        document.dispatchEvent(new Event('visibilitychange'));
        await flushMicrotasks(40);

        expect(sessionCreates).toBe(2);
        expect(core.getState().sessionId).toBe('session-2');
    });

    it('19c. start() resolves even when the initial file sync never answers', async () => {
        fakeSignalR.invokeHandler = () => new Promise(() => undefined);
        const core = createCore({ autoResession: false });

        await core.start();

        expect(core.getState().isConnected).toBe(true);
        expect(core.getState().retry).toBe(false);
        core.dispose();
    });

    it('19d. a stuck file sync does not block auto-resession at the next expiry', async () => {
        let sessionCreates = 0;
        installFetchMock(() => {
            sessionCreates += 1;
            return jsonResponse({ ...SESSION, sessionId: `session-${sessionCreates}`, ttlSeconds: 10 });
        });
        fakeSignalR.invokeHandler = (_connection, _method, sessionId) => {
            if (sessionId === 'session-2') return new Promise(() => undefined);
            return Promise.resolve([]);
        };
        const core = createCore({ autoResession: true });

        await core.start();
        expect(sessionCreates).toBe(1);

        // session-1 expires: renewal creates session-2, whose file sync never answers.
        vi.setSystemTime(Date.now() + 60_000);
        await vi.advanceTimersByTimeAsync(1000);
        await flushMicrotasks(40);
        expect(sessionCreates).toBe(2);
        expect(core.getState().sessionId).toBe('session-2');
        expect(core.getState().isConnected).toBe(true);

        // session-2 expires: it must still be renewed.
        vi.setSystemTime(Date.now() + 60_000);
        await vi.advanceTimersByTimeAsync(1000);
        await flushMicrotasks(40);
        expect(sessionCreates).toBe(3);
        expect(core.getState().sessionId).toBe('session-3');
        expect(core.getState().retry).toBe(false);
        expect(core.getState().retryReason).toBeNull();
        expect(core.getState().isConnected).toBe(true);
        core.dispose();
    });

    it('19e. dispose() during session creation leaves no timer or page listeners', async () => {
        const response = deferred<Response>();
        installFetchMock(() => response.promise);
        const addDoc = vi.spyOn(document, 'addEventListener');
        const addWin = vi.spyOn(window, 'addEventListener');
        const core = createCore({ autoResession: false });

        const startPromise = core.start();
        await flushMicrotasks();
        core.dispose();
        response.resolve(jsonResponse({ ...SESSION, ttlSeconds: 10 }));
        await startPromise;
        await flushMicrotasks();

        expect(core.getState().secondsRemaining).toBeNull();
        expect(vi.getTimerCount()).toBe(0);
        expect(addDoc.mock.calls.some(([name]) => name === 'visibilitychange')).toBe(false);
        expect(addWin.mock.calls.some(([name]) => name === 'pageshow')).toBe(false);
    });

    it('19f. a remount reuses a session created while the widget was disposed, and resumes its countdown', async () => {
        const response = deferred<Response>();
        const fetchMock = installFetchMock(() => response.promise);
        const core = createCore({ autoResession: false });

        const startPromise = core.start();
        await flushMicrotasks();
        core.dispose();
        response.resolve(jsonResponse({ ...SESSION, ttlSeconds: 10 }));
        await startPromise;
        await flushMicrotasks();
        expect(fakeSignalR.connections).toHaveLength(0);

        await core.start();
        await flushMicrotasks();
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(core.getState().isConnected).toBe(true);
        expect(core.getState().secondsRemaining).toBe(10);

        await vi.advanceTimersByTimeAsync(10_000);
        await flushMicrotasks();
        expect(core.getState().retryReason).toBe('expired');
    });

    it('19g. dispose() during retrySession() does not open a connection', async () => {
        const core = createCore({ autoResession: false });
        await core.start();
        await flushMicrotasks();

        const response = deferred<Response>();
        installFetchMock(() => response.promise);
        const retry = core.retrySession();
        await flushMicrotasks(20);
        core.dispose();
        response.resolve(jsonResponse(SESSION));
        await retry;
        await flushMicrotasks();

        expect(fakeSignalR.connections.filter((c) => c.startCount > c.stopCount)).toHaveLength(0);
        expect(core.getState().isConnected).toBe(false);
        expect(vi.getTimerCount()).toBe(0);
    });

    it('20. dispose() removes the countdown listeners and timers', async () => {
        const addDoc = vi.spyOn(document, 'addEventListener');
        const removeDoc = vi.spyOn(document, 'removeEventListener');
        const addWin = vi.spyOn(window, 'addEventListener');
        const removeWin = vi.spyOn(window, 'removeEventListener');

        const { core, fetchMock } = await startWithTtl(10, false);
        expect(addDoc.mock.calls.some(([name]) => name === 'visibilitychange')).toBe(true);
        expect(addWin.mock.calls.some(([name]) => name === 'pageshow')).toBe(true);
        expect(vi.getTimerCount()).toBeGreaterThan(0);

        core.dispose();
        await flushMicrotasks();

        expect(removeDoc.mock.calls.some(([name]) => name === 'visibilitychange')).toBe(true);
        expect(removeWin.mock.calls.some(([name]) => name === 'pageshow')).toBe(true);
        expect(vi.getTimerCount()).toBe(0);

        const callsAfterDispose = fetchMock.mock.calls.length;
        vi.setSystemTime(Date.now() + 60_000);
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('pageshow'));
        await vi.advanceTimersByTimeAsync(5000);
        await flushMicrotasks();

        expect(core.getState().retry).toBe(false);
        expect(fetchMock.mock.calls.length).toBe(callsAfterDispose);
    });
});
