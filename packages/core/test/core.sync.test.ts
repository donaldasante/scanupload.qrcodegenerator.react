import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@microsoft/signalr', () => import('./fake-signalr'));

import { connectScanUploadFiles, type ScanUploadFileOrigin } from '../src/index';
import { fakeSignalR } from './fake-signalr';
import { createCore, deferred, flushMicrotasks, installFetchMock, latestConnection, uploadFile } from './helpers';

function startCore(autoResession = false) {
    const core = createCore({ autoResession });
    return core.start().then(() => ({ core, connection: latestConnection() }));
}

describe('session file sync (W-1, W-2, W-3)', () => {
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

    it('1. keeps a file at 40% missing from the server list, then lets it reach 100% without removals', async () => {
        const { core, connection } = await startCore();
        let removed = 0;
        let cleared = 0;
        core.on('file-removed', () => (removed += 1));
        core.on('files-cleared', () => (cleared += 1));

        await connection.trigger('FileAdded', uploadFile({ id: 'f1', progress: 40, status: 'uploading' }));
        fakeSignalR.invokeHandler = async () => [uploadFile({ id: 'other' })];
        await connection.triggerReconnected();

        expect(core.getState().uploadedFiles.find((f) => f.id === 'f1')?.progress).toBe(40);
        expect(removed).toBe(0);
        expect(cleared).toBe(0);

        await connection.trigger('FileProgress', 'f1', 100);
        expect(core.getState().uploadedFiles.find((f) => f.id === 'f1')?.progress).toBe(100);

        await vi.advanceTimersByTimeAsync(10000);
        expect(removed).toBe(0);
        expect(cleared).toBe(0);
        expect(core.getState().uploadedFiles.some((f) => f.id === 'f1')).toBe(true);
    });

    it('2. marks a locally tracked file that the server stored as 100% success and keeps its thumbnail', async () => {
        const { core, connection } = await startCore();
        await connection.trigger(
            'FileAdded',
            uploadFile({ id: 'f1', progress: 30, status: 'uploading', thumbnailBase64: 'local-thumb' })
        );

        const serverFile = uploadFile({
            id: 'f1',
            progress: 100,
            // The server sends "uploaded", which is not in the status union.
            status: 'uploaded' as 'success',
            url: 'https://hub.scanupload.test/files/f1-signed'
        });
        fakeSignalR.invokeHandler = async () => [serverFile];
        await connection.triggerReconnected();

        const merged = core.getState().uploadedFiles.find((f) => f.id === 'f1');
        expect(merged?.progress).toBe(100);
        expect(merged?.status).toBe('success');
        expect(merged?.thumbnailBase64).toBe('local-thumb');
        expect(merged?.url).toBe('https://hub.scanupload.test/files/f1-signed');
    });

    it('3. keeps a finished file when the server answers with an empty list', async () => {
        const { core, connection } = await startCore();
        await connection.trigger('FileAdded', uploadFile({ id: 'f1', progress: 100 }));
        let removed = 0;
        let cleared = 0;
        core.on('file-removed', () => (removed += 1));
        core.on('files-cleared', () => (cleared += 1));

        fakeSignalR.invokeHandler = async () => [];
        await connection.triggerReconnected();

        expect(core.getState().uploadedFiles.map((f) => f.id)).toEqual(['f1']);
        expect(removed).toBe(0);
        expect(cleared).toBe(0);

        await vi.advanceTimersByTimeAsync(10000);
        expect(core.getState().uploadedFiles.map((f) => f.id)).toEqual(['f1']);
    });

    it('4. removes a finished file missing from two non-empty lists after the second one', async () => {
        const { core, connection } = await startCore();
        await connection.trigger('FileAdded', uploadFile({ id: 'f1', progress: 100 }));
        await connection.trigger('FileAdded', uploadFile({ id: 'f2', progress: 100 }));
        const removed: string[] = [];
        core.on('file-removed', ({ file }) => removed.push(file.id));

        let calls = 0;
        fakeSignalR.invokeHandler = async () => {
            calls += 1;
            return [uploadFile({ id: 'f2' })];
        };
        await connection.triggerReconnected();

        // First non-empty answer without f1: kept and re-checked after 5 s.
        expect(core.getState().uploadedFiles.map((f) => f.id)).toEqual(['f1', 'f2']);
        expect(calls).toBe(1);

        await vi.advanceTimersByTimeAsync(4999);
        expect(core.getState().uploadedFiles.map((f) => f.id)).toEqual(['f1', 'f2']);
        expect(removed).toEqual([]);

        await vi.advanceTimersByTimeAsync(1);
        await flushMicrotasks();
        expect(calls).toBe(2);
        expect(core.getState().uploadedFiles.map((f) => f.id)).toEqual(['f2']);
        expect(removed).toEqual(['f1']);

        await vi.advanceTimersByTimeAsync(15000);
        expect(removed).toEqual(['f1']);
    });

    it('4b. gives a second missing file its own five-second wait before removal', async () => {
        const { core, connection } = await startCore();
        await flushMicrotasks();
        await connection.trigger('FileAdded', uploadFile({ id: 'f1', progress: 100 }));
        await connection.trigger('FileAdded', uploadFile({ id: 'f2', progress: 100 }));
        const removed: string[] = [];
        core.on('file-removed', ({ file }) => removed.push(file.id));

        let answer = [uploadFile({ id: 'f2' })];
        fakeSignalR.invokeHandler = async () => answer;

        // t=0: f1 is missing, f2 is still on the server.
        await connection.triggerReconnected();
        expect(core.getState().uploadedFiles.map((f) => f.id)).toEqual(['f1', 'f2']);

        // t=4.9s: f2 also goes missing.
        await vi.advanceTimersByTimeAsync(4900);
        answer = [uploadFile({ id: 'f3' })];
        await connection.triggerReconnected();
        expect(removed).toEqual([]);

        // t=5.0s: only f1 has waited its full five seconds.
        await vi.advanceTimersByTimeAsync(100);
        await flushMicrotasks();
        expect(removed).toEqual(['f1']);
        expect(core.getState().uploadedFiles.map((f) => f.id)).toContain('f2');

        // t=9.9s: f2 has not waited five seconds yet.
        await vi.advanceTimersByTimeAsync(4899);
        await flushMicrotasks();
        expect(removed).toEqual(['f1']);
        expect(core.getState().uploadedFiles.map((f) => f.id)).toContain('f2');

        // t=10.0s: f2's own wait is complete.
        await vi.advanceTimersByTimeAsync(1);
        await flushMicrotasks();
        expect(removed).toEqual(['f1', 'f2']);
    });

    it('4c. does not remove a newly missing file when the re-check was queued behind a slow request', async () => {
        const { core, connection } = await startCore();
        await flushMicrotasks();
        await connection.trigger('FileAdded', uploadFile({ id: 'f1', progress: 100 }));
        await connection.trigger('FileAdded', uploadFile({ id: 'f2', progress: 100 }));
        const removed: string[] = [];
        core.on('file-removed', ({ file }) => removed.push(file.id));

        const slow = deferred<unknown>();
        let calls = 0;
        fakeSignalR.invokeHandler = async () => {
            calls += 1;
            if (calls === 1) return [uploadFile({ id: 'f2' })]; // t=0: f1 missing
            if (calls === 2) return slow.promise; // slow reconnect started at t=4.9s
            return [uploadFile({ id: 'f3' })]; // re-checks
        };

        await connection.triggerReconnected();
        expect(calls).toBe(1);

        await vi.advanceTimersByTimeAsync(4900);
        const slowReconnect = connection.triggerReconnected();
        await flushMicrotasks();
        expect(calls).toBe(2);

        // t=5.0s: the re-check timer fires and queues behind the slow request.
        await vi.advanceTimersByTimeAsync(100);
        expect(calls).toBe(2);

        // t=5.1s: the slow request answers reporting f2 missing; the queued
        // re-check then runs immediately.
        await vi.advanceTimersByTimeAsync(100);
        slow.resolve([uploadFile({ id: 'f3' })]);
        await slowReconnect;
        await flushMicrotasks();

        expect(calls).toBe(3);
        // f1 has waited its five seconds and is removed; f2 has not, so it stays.
        expect(removed).toEqual(['f1']);
        expect(core.getState().uploadedFiles.map((f) => f.id)).toContain('f2');

        await vi.advanceTimersByTimeAsync(4999);
        await flushMicrotasks();
        expect(removed).toEqual(['f1']);
        expect(core.getState().uploadedFiles.map((f) => f.id)).toContain('f2');

        await vi.advanceTimersByTimeAsync(1);
        await flushMicrotasks();
        expect(removed).toEqual(['f1', 'f2']);
    });

    it('4d. measures the five-second wait from when the re-check was sent, not from its answer', async () => {
        const { core, connection } = await startCore();
        await flushMicrotasks();
        await connection.trigger('FileAdded', uploadFile({ id: 'f1', progress: 100 }));
        await connection.trigger('FileAdded', uploadFile({ id: 'f2', progress: 100 }));
        const removed: string[] = [];
        core.on('file-removed', ({ file }) => removed.push(file.id));

        fakeSignalR.invokeHandler = async () => [uploadFile({ id: 'f2' })];
        await connection.triggerReconnected();

        // t=4.9s: f2 goes missing. t=5.0s: the re-check for f1 is sent.
        await vi.advanceTimersByTimeAsync(4900);
        fakeSignalR.invokeHandler = async () => [uploadFile({ id: 'f3' })];
        await connection.triggerReconnected();
        const slow = deferred<unknown>();
        let calls = 0;
        fakeSignalR.invokeHandler = async () => {
            calls += 1;
            if (calls === 1) return slow.promise;
            return [uploadFile({ id: 'f2' }), uploadFile({ id: 'f3' })];
        };
        await vi.advanceTimersByTimeAsync(100);
        expect(calls).toBe(1);

        // The answer takes six seconds, but still describes t=5.0s.
        await vi.advanceTimersByTimeAsync(6000);
        slow.resolve([uploadFile({ id: 'f3' })]);
        await flushMicrotasks(20);
        expect(removed).toEqual(['f1']);

        // f2 gets its own re-check, which finds it.
        await vi.advanceTimersByTimeAsync(1);
        await flushMicrotasks(20);
        expect(calls).toBe(2);
        expect(removed).toEqual(['f1']);
        expect(core.getState().uploadedFiles.map((f) => f.id)).toContain('f2');
    });

    it('5. keeps a finished file missing from the first list but present in the second', async () => {
        const { core, connection } = await startCore();
        await connection.trigger('FileAdded', uploadFile({ id: 'f1', progress: 100 }));
        let removed = 0;
        core.on('file-removed', () => (removed += 1));

        let calls = 0;
        fakeSignalR.invokeHandler = async () => {
            calls += 1;
            if (calls === 1) return [uploadFile({ id: 'f2' })];
            return [
                uploadFile({ id: 'f1', url: 'https://hub.scanupload.test/files/f1-updated' }),
                uploadFile({ id: 'f2' })
            ];
        };
        await connection.triggerReconnected();
        expect(core.getState().uploadedFiles.some((f) => f.id === 'f1')).toBe(true);

        await vi.advanceTimersByTimeAsync(5000);
        await flushMicrotasks();

        expect(calls).toBe(2);
        expect(removed).toBe(0);
        const f1 = core.getState().uploadedFiles.find((f) => f.id === 'f1');
        expect(f1?.url).toBe('https://hub.scanupload.test/files/f1-updated');
    });

    it('6. does not bring back a file removed while the request was running', async () => {
        const { core, connection } = await startCore();
        await connection.trigger('FileAdded', uploadFile({ id: 'f1', progress: 100 }));

        const answer = deferred<unknown>();
        fakeSignalR.invokeHandler = () => answer.promise;
        const reconnect = connection.triggerReconnected();
        await flushMicrotasks();

        await connection.trigger('FileRemoved', uploadFile({ id: 'f1', progress: 100 }));
        expect(core.getState().uploadedFiles).toEqual([]);

        answer.resolve([uploadFile({ id: 'f1', progress: 100 })]);
        await reconnect;
        await flushMicrotasks();

        expect(core.getState().uploadedFiles).toEqual([]);
    });

    it('7. discards an answer that arrives after FilesCleared and asks once more', async () => {
        const { core, connection } = await startCore();
        await connection.trigger('FileAdded', uploadFile({ id: 'f1', progress: 100 }));

        const first = deferred<unknown>();
        let calls = 0;
        fakeSignalR.invokeHandler = async () => {
            calls += 1;
            if (calls === 1) return first.promise;
            return [uploadFile({ id: 'f2' })];
        };

        const reconnect = connection.triggerReconnected();
        await flushMicrotasks();
        await connection.trigger('FilesCleared');
        expect(core.getState().uploadedFiles).toEqual([]);

        first.resolve([uploadFile({ id: 'f1', progress: 100 })]);
        await reconnect;
        await flushMicrotasks();

        expect(calls).toBe(2);
        expect(core.getState().uploadedFiles.map((f) => f.id)).toEqual(['f2']);
    });

    it('8. keeps a file announced while the request was running', async () => {
        const { core, connection } = await startCore();
        await connection.trigger('FileAdded', uploadFile({ id: 'f1', progress: 100 }));

        const answer = deferred<unknown>();
        fakeSignalR.invokeHandler = () => answer.promise;
        const reconnect = connection.triggerReconnected();
        await flushMicrotasks();

        await connection.trigger('FileAdded', uploadFile({ id: 'f2', progress: 40, status: 'uploading' }));
        answer.resolve([uploadFile({ id: 'f1', url: 'https://hub.scanupload.test/files/f1-server' })]);
        await reconnect;
        await flushMicrotasks();

        const ids = core.getState().uploadedFiles.map((f) => f.id);
        expect(ids).toEqual(['f1', 'f2']);
        expect(core.getState().uploadedFiles.find((f) => f.id === 'f1')?.url).toBe(
            'https://hub.scanupload.test/files/f1-server'
        );
    });

    it('9. keeps the list and reports connected when the sync request rejects', async () => {
        const { core, connection } = await startCore();
        await connection.trigger('FileAdded', uploadFile({ id: 'f1', progress: 100 }));

        fakeSignalR.invokeHandler = async () => {
            throw new Error('lookup failed');
        };
        await connection.triggerReconnected();

        expect(core.getState().isConnected).toBe(true);
        expect(core.getState().uploadedFiles.map((f) => f.id)).toEqual(['f1']);
    });

    it('9b. contains an error thrown by a subscriber during a sync and still runs the queued sync', async () => {
        const { core, connection } = await startCore();
        await flushMicrotasks();
        const unhandled = vi.fn();
        process.on('unhandledRejection', unhandled);
        try {
            const first = deferred<unknown>();
            let calls = 0;
            fakeSignalR.invokeHandler = async () => {
                calls += 1;
                return calls === 1 ? first.promise : [uploadFile({ id: 'f1' }), uploadFile({ id: 'f2' })];
            };
            void connection.triggerReconnected();
            void connection.triggerReconnected();
            await flushMicrotasks();

            core.subscribe(() => {
                throw new Error('subscriber failed');
            });
            first.resolve([uploadFile({ id: 'f1' })]);
            await flushMicrotasks(30);
            // Unhandled rejections are reported after the microtask queue drains.
            vi.useRealTimers();
            await new Promise((resolve) => setTimeout(resolve, 0));

            expect(calls).toBe(2);
            expect(core.getState().uploadedFiles.map((f) => f.id)).toEqual(['f1', 'f2']);
            expect(unhandled).not.toHaveBeenCalled();
        } finally {
            process.off('unhandledRejection', unhandled);
        }
    });

    it('10a. ignores an answer that arrives after retrySession()', async () => {
        const { core, connection } = await startCore();
        await connection.trigger('FileAdded', uploadFile({ id: 'f1', progress: 100 }));

        const oldAnswer = deferred<unknown>();
        fakeSignalR.invokeHandler = async (conn) => {
            if (conn === connection) return oldAnswer.promise;
            return [];
        };

        const reconnect = connection.triggerReconnected();
        await flushMicrotasks();

        await core.retrySession();
        const newSessionId = core.getState().sessionId;
        oldAnswer.resolve([uploadFile({ id: 'late-file' })]);
        await reconnect;
        await flushMicrotasks();

        expect(core.getState().sessionId).toBe(newSessionId);
        expect(core.getState().uploadedFiles.some((f) => f.id === 'late-file')).toBe(false);
    });

    it('10b. ignores an answer that arrives after dispose()', async () => {
        const { core, connection } = await startCore();
        await connection.trigger('FileAdded', uploadFile({ id: 'f1', progress: 100 }));

        const answer = deferred<unknown>();
        fakeSignalR.invokeHandler = () => answer.promise;
        const reconnect = connection.triggerReconnected();
        await flushMicrotasks();

        core.dispose();
        const before = core.getState().uploadedFiles;
        answer.resolve([uploadFile({ id: 'late-file' })]);
        await reconnect;
        await flushMicrotasks();

        expect(core.getState().uploadedFiles).toBe(before);
        expect(core.getState().uploadedFiles.some((f) => f.id === 'late-file')).toBe(false);
    });

    it('11. adds a file already on the server after start() with origin restored', async () => {
        fakeSignalR.invokeHandler = async () => [uploadFile({ id: 's1' })];
        const core = createCore({ autoResession: false });
        const added: Array<{ id: string; origin: ScanUploadFileOrigin }> = [];
        core.on('file-added', ({ file, origin }) => added.push({ id: file.id, origin }));

        await core.start();
        await flushMicrotasks();

        expect(core.getState().uploadedFiles.map((f) => f.id)).toEqual(['s1']);
        expect(added).toEqual([{ id: 's1', origin: 'restored' }]);
    });

    it('12. reloads a cached session after dispose followed by start()', async () => {
        fakeSignalR.invokeHandler = async () => [uploadFile({ id: 's1' })];
        const core = createCore({ autoResession: false });
        await core.start();
        await flushMicrotasks();
        expect(core.getState().uploadedFiles.map((f) => f.id)).toEqual(['s1']);

        core.dispose();
        expect(core.getState().uploadedFiles).toEqual([]);

        const added: Array<{ id: string; origin: ScanUploadFileOrigin }> = [];
        core.on('file-added', ({ file, origin }) => added.push({ id: file.id, origin }));
        await core.start();
        await flushMicrotasks();

        expect(core.getState().uploadedFiles.map((f) => f.id)).toEqual(['s1']);
        expect(added).toEqual([{ id: 's1', origin: 'restored' }]);
        // The cached session was reused: only one session create happened.
        expect(fakeSignalR.connections).toHaveLength(2);
    });

    it('13. adds a file whose live progress reached 100% with origin live, including on a later try', async () => {
        const { core, connection } = await startCore();
        const added: Array<{ id: string; origin: ScanUploadFileOrigin }> = [];
        core.on('file-added', ({ file, origin }) => added.push({ id: file.id, origin }));

        let calls = 0;
        fakeSignalR.invokeHandler = async () => {
            calls += 1;
            if (calls === 1) return [];
            return [uploadFile({ id: 'live-1' })];
        };

        await connection.trigger('FileProgress', 'live-1', 100);
        expect(core.getState().uploadedFiles).toEqual([]);
        expect(calls).toBe(0);

        await vi.advanceTimersByTimeAsync(2000);
        await flushMicrotasks();
        expect(calls).toBe(1);
        expect(core.getState().uploadedFiles).toEqual([]);

        await vi.advanceTimersByTimeAsync(1000);
        await flushMicrotasks();
        expect(calls).toBe(2);
        expect(core.getState().uploadedFiles.map((f) => f.id)).toEqual(['live-1']);
        expect(added).toEqual([{ id: 'live-1', origin: 'live' }]);
    });

    it('14a. asks at most four times for an unknown id that never appears', async () => {
        const { connection } = await startCore();
        let calls = 0;
        fakeSignalR.invokeHandler = async () => {
            calls += 1;
            return [];
        };

        await connection.trigger('FileProgress', 'ghost', 100);
        await vi.advanceTimersByTimeAsync(2000);
        await flushMicrotasks();
        expect(calls).toBe(1);

        await vi.advanceTimersByTimeAsync(1000);
        await flushMicrotasks();
        expect(calls).toBe(2);

        await vi.advanceTimersByTimeAsync(3000);
        await flushMicrotasks();
        expect(calls).toBe(3);

        await vi.advanceTimersByTimeAsync(8000);
        await flushMicrotasks();
        expect(calls).toBe(4);

        await vi.advanceTimersByTimeAsync(60000);
        await flushMicrotasks();
        expect(calls).toBe(4);

        // Repeated 100% events for the same id do not start a second watch.
        await connection.trigger('FileProgress', 'ghost', 100);
        await vi.advanceTimersByTimeAsync(60000);
        await flushMicrotasks();
        expect(calls).toBe(4);
    });

    it('14b. causes no request when FileAdded arrives within 2 seconds of 100%', async () => {
        const { connection } = await startCore();
        let calls = 0;
        fakeSignalR.invokeHandler = async () => {
            calls += 1;
            return [];
        };

        await connection.trigger('FileProgress', 'late-added', 100);
        await vi.advanceTimersByTimeAsync(1999);
        await connection.trigger('FileAdded', uploadFile({ id: 'late-added' }));
        await vi.advanceTimersByTimeAsync(20000);
        await flushMicrotasks();

        expect(calls).toBe(0);
    });

    it('15. ignores a late 100% progress event for a removed file', async () => {
        const { core, connection } = await startCore();
        await connection.trigger('FileAdded', uploadFile({ id: 'f1', progress: 50, status: 'uploading' }));
        await connection.trigger('FileRemoved', uploadFile({ id: 'f1', progress: 50, status: 'uploading' }));

        let calls = 0;
        fakeSignalR.invokeHandler = async () => {
            calls += 1;
            return [uploadFile({ id: 'f1' })];
        };

        await connection.trigger('FileProgress', 'f1', 100);
        await vi.advanceTimersByTimeAsync(20000);
        await flushMicrotasks();

        expect(calls).toBe(0);
        expect(core.getState().uploadedFiles).toEqual([]);
    });

    it('15b. reports a file discovered by the five-second re-check as restored', async () => {
        const { core, connection } = await startCore();
        await flushMicrotasks();
        await connection.trigger('FileAdded', uploadFile({ id: 'f1', progress: 100 }));
        const added: Array<{ id: string; origin: ScanUploadFileOrigin }> = [];
        core.on('file-added', ({ file, origin }) => added.push({ id: file.id, origin }));

        let calls = 0;
        fakeSignalR.invokeHandler = async () => {
            calls += 1;
            if (calls === 1) return [uploadFile({ id: 'f2' })]; // f1 missing at t=0
            return [uploadFile({ id: 'f1' }), uploadFile({ id: 'f2' }), uploadFile({ id: 'missed' })];
        };

        await connection.triggerReconnected();
        expect(core.getState().uploadedFiles.map((f) => f.id)).toEqual(['f1', 'f2']);
        expect(added).toEqual([{ id: 'f2', origin: 'restored' }]);

        await vi.advanceTimersByTimeAsync(5000);
        await flushMicrotasks();

        expect(calls).toBe(2);
        expect(added).toEqual([
            { id: 'f2', origin: 'restored' },
            { id: 'missed', origin: 'restored' }
        ]);
    });

    it('15c. reports a file found by its own 100% progress as live even when a reconnect sync is queued', async () => {
        const { core, connection } = await startCore();
        await flushMicrotasks();
        const added: Array<{ id: string; origin: ScanUploadFileOrigin }> = [];
        core.on('file-added', ({ file, origin }) => added.push({ id: file.id, origin }));

        const progressSync = deferred<unknown>();
        let calls = 0;
        fakeSignalR.invokeHandler = async () => {
            calls += 1;
            if (calls === 1) return progressSync.promise; // progress-watch sync
            return [uploadFile({ id: 'live-file' })]; // queued reconnect sync
        };

        await connection.trigger('FileProgress', 'live-file', 100);
        await vi.advanceTimersByTimeAsync(2000);
        await flushMicrotasks();
        expect(calls).toBe(1);

        // A reconnect occurs while the progress-triggered sync is still running.
        const reconnect = connection.triggerReconnected();
        await flushMicrotasks();

        progressSync.resolve([]);
        await reconnect;
        await flushMicrotasks();

        expect(calls).toBe(2);
        expect(added).toEqual([{ id: 'live-file', origin: 'live' }]);
    });

    it('16. forwards a file once, even after several reconnects', async () => {
        fakeSignalR.invokeHandler = async () => [uploadFile({ id: 'shared' })];
        const core = createCore({ autoResession: false });
        await core.start();
        const connection = latestConnection();

        const baseFetch = global.fetch;
        vi.stubGlobal(
            'fetch',
            vi.fn(async (input: RequestInfo | URL) => {
                const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
                if (url.includes('/files/')) {
                    const blob = new Blob(['hello'], { type: 'image/jpeg' });
                    return {
                        ok: true,
                        status: 200,
                        statusText: 'OK',
                        headers: { get: () => 'image/jpeg' },
                        blob: async () => blob
                    } as unknown as Response;
                }
                return (baseFetch as typeof fetch)(input);
            })
        );

        const add = vi.fn(() => 'target-1');
        const bridge = connectScanUploadFiles({ core, sink: { add } });
        await flushMicrotasks();
        await vi.advanceTimersByTimeAsync(0);
        await flushMicrotasks();

        expect(add).toHaveBeenCalledTimes(1);
        expect(bridge.forwarded.get('shared')).toBe('target-1');

        for (let i = 0; i < 3; i += 1) {
            await connection.triggerReconnected(`connection-${i}`);
            await vi.advanceTimersByTimeAsync(0);
            await flushMicrotasks();
        }

        expect(add).toHaveBeenCalledTimes(1);
        bridge.disconnect();
    });
});
