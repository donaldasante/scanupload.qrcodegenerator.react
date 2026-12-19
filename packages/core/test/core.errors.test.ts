import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@microsoft/signalr', () => import('./fake-signalr'));

import { ApiError, getRetryMessage, postData } from '../src/index';
import { fakeSignalR } from './fake-signalr';
import {
    SESSION,
    createCore,
    flushMicrotasks,
    htmlResponse,
    installFetchMock,
    jsonResponse,
    latestConnection
} from './helpers';

function problem(title: string, status: number, extra: Record<string, unknown> = {}): Response {
    return jsonResponse(
        {
            type: 'https://tools.ietf.org/html/rfc7807',
            title,
            status,
            detail: 'Tenant 12345 is not allowed',
            ...extra
        },
        status
    );
}

describe('retry reasons and messages (W-5)', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
        fakeSignalR.reset();
        installFetchMock();
        vi.spyOn(console, 'log').mockImplementation(() => undefined);
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    async function reasonFor(responder: () => Response | Promise<Response>) {
        installFetchMock(responder);
        const core = createCore({ autoResession: false });
        await core.start();
        await flushMicrotasks();
        return core;
    }

    const cases: Array<{ label: string; responder: () => Response; reason: string; status: number | null }> = [
        {
            label: '409 TooManyActiveSessions',
            responder: () => problem('UploadSession.TooManyActiveSessions', 409),
            reason: 'too-many-sessions',
            status: 409
        },
        {
            label: '409 with no readable code',
            responder: () => htmlResponse('<html>conflict</html>', 409, 'Conflict'),
            reason: 'too-many-sessions',
            status: 409
        },
        {
            label: '429 rate limit',
            responder: () =>
                problem('Too many requests.', 429, { code: 'rate_limit_exceeded' }),
            reason: 'rate-limited',
            status: 429
        },
        {
            label: '409 DnsNotAllowed',
            responder: () => problem('UploadSession.DnsNotAllowed', 409),
            reason: 'origin-not-allowed',
            status: 409
        },
        {
            label: '409 OriginSchemeNotAllowed',
            responder: () => problem('UploadSession.OriginSchemeNotAllowed', 409),
            reason: 'origin-not-allowed',
            status: 409
        },
        {
            label: '400 InvalidOrigin',
            responder: () => problem('UploadSession.InvalidOrigin', 400),
            reason: 'origin-not-allowed',
            status: 400
        },
        {
            label: '409 TenantNotActive',
            responder: () => problem('UploadSession.TenantNotActive', 409),
            reason: 'unavailable',
            status: 409
        },
        {
            label: '404 TenantNotFound',
            responder: () => problem('UploadSession.TenantNotFound', 404),
            reason: 'unavailable',
            status: 404
        },
        {
            label: '400 MissingClientId',
            responder: () => problem('UploadSession.MissingClientId', 400),
            reason: 'unavailable',
            status: 400
        },
        {
            label: '500 anything else',
            responder: () => problem('InternalServerError', 500),
            reason: 'unknown',
            status: 500
        },
        {
            label: '409 with an unrecognised title',
            responder: () => problem('SomethingElse', 409),
            reason: 'unknown',
            status: 409
        }
    ];

    it.each(cases)('22. maps $label to $reason', async ({ responder, reason, status }) => {
        const core = await reasonFor(responder);
        expect(core.getState().retry).toBe(true);
        expect(core.getState().retryReason).toBe(reason);
        expect(core.getState().errorCode).toBe(status);
    });

    it('22b. maps a network failure without an HTTP answer to connection', async () => {
        const core = await reasonFor(() => Promise.reject(new Error('offline')));
        expect(core.getState().retry).toBe(true);
        expect(core.getState().retryReason).toBe('connection');
        expect(core.getState().errorCode).toBeNull();
    });

    it('22c. maps a SignalR start failure after session creation to connection', async () => {
        fakeSignalR.nextStartError = new Error('websocket failed');
        const core = createCore({ autoResession: false });
        await core.start();
        expect(core.getState().retry).toBe(true);
        expect(core.getState().retryReason).toBe('connection');
        expect(core.getState().errorCode).toBeNull();
    });

    it('22d. maps sessionDisconnected to ended', async () => {
        const core = createCore({ autoResession: false });
        await core.start();
        const connection = latestConnection();

        await connection.trigger('sessionDisconnected');
        await flushMicrotasks();

        expect(core.getState().retry).toBe(true);
        expect(core.getState().retryReason).toBe('ended');
    });

    it('22e. maps countdown expiry with autoResession false to expired', async () => {
        installFetchMock(() => jsonResponse({ ...SESSION, ttlSeconds: 10 }));
        const core = createCore({ autoResession: false });
        await core.start();
        vi.setSystemTime(Date.now() + 60_000);
        await vi.advanceTimersByTimeAsync(1000);
        await flushMicrotasks();

        expect(core.getState().retry).toBe(true);
        expect(core.getState().retryReason).toBe('expired');
    });

    it('22f. keeps the create failure reason after a remount when the cached session expired', async () => {
        installFetchMock(() => jsonResponse({ ...SESSION, ttlSeconds: 10 }));
        const core = createCore({ autoResession: false });
        await core.start();
        await flushMicrotasks();
        expect(fakeSignalR.connections).toHaveLength(1);

        vi.setSystemTime(Date.now() + 60_000);
        core.dispose();

        installFetchMock(() =>
            jsonResponse({ title: 'UploadSession.TooManyActiveSessions', status: 409 }, 409)
        );
        await core.start();
        await flushMicrotasks();

        expect(core.getState().retry).toBe(true);
        expect(core.getState().retryReason).toBe('too-many-sessions');
        expect(core.getState().errorCode).toBe(409);
        // Nothing of the expired session is left for the UI to show.
        expect(core.getState().deviceLoginUrl).toBe('');
        expect(core.getState().sessionId).toBeNull();
        expect(core.getState().expiresAt).toBeNull();
        // The expired cached session must not be used for a connection attempt.
        expect(fakeSignalR.connections).toHaveLength(1);
    });

    it('22g. reports a 200 with an unreadable body as unknown, not a connection error', async () => {
        installFetchMock(() => jsonResponse('{not-valid-json', 200));
        const core = createCore({ autoResession: false });
        await core.start();
        await flushMicrotasks();

        expect(core.getState().retry).toBe(true);
        expect(core.getState().retryReason).toBe('unknown');
    });

    it('22h. does not cache an HTML page sent with a 200 as a session', async () => {
        installFetchMock(() => htmlResponse('<html>sign in</html>', 200, 'OK'));
        const core = createCore({ autoResession: false });
        await core.start();
        expect(core.getState().retryReason).toBe('unknown');

        core.dispose();
        const fetchMock = installFetchMock();
        await core.start();
        await flushMicrotasks();
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(core.getState().isConnected).toBe(true);
        expect(core.getState().retryReason).toBeNull();
    });

    it('23. clears retryReason after a successful retry, and keeps the new reason when it fails again', async () => {
        let response: () => Response = () => problem('UploadSession.TooManyActiveSessions', 409);
        installFetchMock(() => response());

        const core = createCore({ autoResession: false });
        await core.start();
        expect(core.getState().retryReason).toBe('too-many-sessions');

        // Second attempt fails with a different cause: the fallback in
        // retrySession() must not overwrite it with "connection".
        response = () => problem('Too many requests.', 429);
        await core.retrySession();
        expect(core.getState().retry).toBe(true);
        expect(core.getState().retryReason).toBe('rate-limited');

        response = () => jsonResponse(SESSION);
        await core.retrySession();
        expect(core.getState().retry).toBe(false);
        expect(core.getState().retryReason).toBeNull();
        expect(core.getState().isConnected).toBe(true);
    });

    it('24. keeps the HTTP status for an HTML error body', async () => {
        installFetchMock(() => htmlResponse('<html><body>Bad Gateway</body></html>', 502));
        const core = createCore({ autoResession: false });
        await core.start();

        expect(core.getState().errorCode).toBe(502);
        expect(core.getState().retry).toBe(true);
        expect(core.getState().retryReason).toBe('unknown');

        await expect(postData('https://hub.scanupload.test/session')).rejects.toMatchObject({
            name: 'ApiError',
            status: 502,
            response: '<html><body>Bad Gateway</body></html>'
        });
        await expect(postData('https://hub.scanupload.test/session')).rejects.toBeInstanceOf(ApiError);
    });

    it('25. getRetryMessage returns the expected text for every reason and a default when missing', () => {
        expect(getRetryMessage({ retryReason: 'too-many-sessions' })).toBe(
            'Too many uploads are open on this site right now. Try again in a few minutes.'
        );
        expect(getRetryMessage({ retryReason: 'rate-limited' })).toBe('Too many attempts. Wait a moment, then try again.');
        expect(getRetryMessage({ retryReason: 'origin-not-allowed' })).toBe(
            'This website is not allowed to start uploads. Please contact the site owner.'
        );
        expect(getRetryMessage({ retryReason: 'unavailable' })).toBe(
            'Uploads are not available on this website. Please contact the site owner.'
        );
        expect(getRetryMessage({ retryReason: 'expired' })).toBe('This code has expired. Get a new one to continue.');
        expect(getRetryMessage({ retryReason: 'ended' })).toBe(
            'This upload session has ended. Start a new one to continue.'
        );
        expect(getRetryMessage({ retryReason: 'connection' })).toBe(
            'Could not connect. Check your internet connection and try again.'
        );
        expect(getRetryMessage({ retryReason: 'unknown' })).toBe(
            'Could not start an upload session. Please try again.'
        );

        const fallback = 'Could not start an upload session. Please try again.';
        expect(getRetryMessage({})).toBe(fallback);
        expect(getRetryMessage({ retryReason: null })).toBe(fallback);
        expect(getRetryMessage(null)).toBe(fallback);
    });
});
