// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@microsoft/signalr', () => import('./fake-signalr'));

import { fakeSignalR } from './fake-signalr';
import { createCore, flushMicrotasks, installFetchMock, latestConnection } from './helpers';

describe('server rendering (W-4)', () => {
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

    it('21. can be created, started and disposed without window and document', async () => {
        expect(typeof window).toBe('undefined');
        expect(typeof document).toBe('undefined');

        const core = createCore({ autoResession: false });
        await core.start();
        expect(core.getState().isConnected).toBe(true);

        core.dispose();
        await flushMicrotasks();
        expect(latestConnection().stopCount).toBe(1);
        expect(core.getState().isConnected).toBe(false);

        await vi.advanceTimersByTimeAsync(60_000);
        await flushMicrotasks();
    });
});
