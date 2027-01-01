import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@microsoft/signalr', () => import('./fake-signalr'));

import { connectScanUploadFiles, type ScanUploadCompletion } from '../src/index';
import { fakeSignalR } from './fake-signalr';
import {
    SESSION,
    createCore,
    deferred,
    flushMicrotasks,
    installFetchMock,
    jsonResponse,
    latestConnection,
    uploadFile
} from './helpers';

const DONE_AT = '2026-01-01T00:01:00Z';

describe('session completion', () => {
    let fetchMock: ReturnType<typeof installFetchMock>;
    let created: number;

    const disconnects = () =>
        fetchMock.mock.calls.map(([input]) => String(input)).filter((url) => url.includes('/disconnect'));

    async function startCore(options: { autoResession?: boolean; newHub?: boolean } = {}) {
        if (options.newHub !== false) {
            fakeSignalR.stateHandler = async () => ({ status: 'FileUploadsStarted', completedAt: null, completedBy: null });
        }
        const core = createCore({ autoResession: options.autoResession ?? false });
        const completions: ScanUploadCompletion[] = [];
        const cleared = vi.fn();
        const removed = vi.fn();
        core.on('session-completed', (event) => completions.push(event));
        core.on('files-cleared', cleared);
        core.on('file-removed', removed);
        await core.start();
        await flushMicrotasks();
        return { core, connection: latestConnection(), completions, cleared, removed };
    }

    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
        fakeSignalR.reset();
        created = 0;
        fetchMock = installFetchMock(() => {
            created += 1;
            return jsonResponse({ ...SESSION, sessionId: `session-${created}` });
        });
        vi.spyOn(console, 'log').mockImplementation(() => undefined);
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('reports Done once, with the final server list, and keeps the files', async () => {
        const { core, connection, completions, cleared } = await startCore();
        await connection.trigger('FileAdded', uploadFile({ id: 'f1' }));
        fakeSignalR.invokeHandler = async () => [uploadFile({ id: 'f1' }), uploadFile({ id: 'missed' })];

        await connection.trigger('SessionCompleted', 'session-1', DONE_AT, 'user');
        await connection.trigger('SessionCompleted', 'session-1', DONE_AT, 'user');
        await flushMicrotasks();

        expect(completions).toHaveLength(1);
        expect(completions[0]).toMatchObject({ sessionId: 'session-1', completedBy: 'user' });
        expect(completions[0].files.map((f) => f.id)).toEqual(['f1', 'missed']);
        expect(core.getState()).toMatchObject({
            completed: true,
            completedBy: 'user',
            retry: false,
            loading: false,
            deviceLoginUrl: '',
            secondsRemaining: null,
            isConnected: false
        });
        expect(core.getState().uploadedFiles).toHaveLength(2);
        expect(connection.stopCount).toBe(1);
        expect(cleared).not.toHaveBeenCalled();
        expect(disconnects()).toEqual([]);
    });

    it('ignores a completion for another session', async () => {
        const { core, connection, completions } = await startCore();
        await connection.trigger('SessionCompleted', 'someone-else', DONE_AT, 'user');
        await flushMicrotasks();
        expect(completions).toEqual([]);
        expect(core.getState().completed).toBe(false);
    });

    it('finds out after a reconnect that Done was tapped while offline', async () => {
        const { connection, completions } = await startCore();
        fakeSignalR.stateHandler = async () => ({ status: 'Completed', completedAt: DONE_AT, completedBy: 'api' });
        fakeSignalR.invokeHandler = async () => [uploadFile({ id: 'f1' })];
        await connection.triggerReconnected();
        await flushMicrotasks();
        expect(completions).toHaveLength(1);
        expect(completions[0].completedBy).toBe('api');
        expect(completions[0].files).toHaveLength(1);
    });

    it('drops uploads that never finished', async () => {
        const { core, connection, completions, removed } = await startCore();
        await connection.trigger('FileAdded', uploadFile({ id: 'f1' }));
        await connection.trigger('FileAdded', uploadFile({ id: 'half', progress: 40, status: 'uploading' }));
        fakeSignalR.invokeHandler = async () => [uploadFile({ id: 'f1' })];
        await connection.trigger('SessionCompleted', 'session-1', DONE_AT, 'api');
        await flushMicrotasks();
        expect(completions[0].files.map((f) => f.id)).toEqual(['f1']);
        expect(core.getState().uploadedFiles.map((f) => f.id)).toEqual(['f1']);
        expect(removed).toHaveBeenCalledTimes(1);
    });

    it('still reports when the server never sends the final list', async () => {
        const { connection, completions } = await startCore();
        await connection.trigger('FileAdded', uploadFile({ id: 'f1' }));
        fakeSignalR.invokeHandler = () => new Promise(() => undefined);
        await connection.trigger('SessionCompleted', 'session-1', DONE_AT, 'user');
        await vi.advanceTimersByTimeAsync(4000);
        expect(completions).toHaveLength(0);
        await vi.advanceTimersByTimeAsync(1500);
        expect(completions).toHaveLength(1);
        expect(completions[0].files.map((f) => f.id)).toEqual(['f1']);
    });

    it('ignores clears, removals and the disconnect that follow completion', async () => {
        const { core, connection, completions, cleared, removed } = await startCore();
        await connection.trigger('FileAdded', uploadFile({ id: 'f1' }));
        const answer = deferred<unknown>();
        fakeSignalR.invokeHandler = () => answer.promise;
        await connection.trigger('SessionCompleted', 'session-1', DONE_AT, 'expiry');
        await connection.trigger('FileRemoved', uploadFile({ id: 'f1' }));
        await connection.trigger('FilesCleared');
        await connection.trigger('sessionReset');
        await connection.trigger('sessionDisconnected');
        connection.triggerClose();
        answer.reject(new Error('closed'));
        await flushMicrotasks();
        expect(completions).toHaveLength(1);
        expect(core.getState()).toMatchObject({ completed: true, retry: false });
        expect(core.getState().uploadedFiles).toHaveLength(1);
        expect(cleared).not.toHaveBeenCalled();
        expect(removed).not.toHaveBeenCalled();
    });

    it('stops the countdown: no new session starts after Done, even with autoResession', async () => {
        const { core, connection } = await startCore({ autoResession: true });
        fakeSignalR.invokeHandler = async () => [uploadFile({ id: 'f1' })];
        await connection.trigger('SessionCompleted', 'session-1', DONE_AT, 'user');
        await vi.advanceTimersByTimeAsync(SESSION.ttlSeconds * 2000);
        expect(created).toBe(1);
        expect(core.getState().completed).toBe(true);
        expect(core.getState().uploadedFiles).toHaveLength(1);
    });

    it('starts again with "Upload more" without reporting the finished files as cleared', async () => {
        const { core, connection, completions, cleared, removed } = await startCore();
        fakeSignalR.invokeHandler = async () => [uploadFile({ id: 'f1' })];
        await connection.trigger('SessionCompleted', 'session-1', DONE_AT, 'user');
        await flushMicrotasks();

        fakeSignalR.invokeHandler = async () => [];
        await core.retrySession();
        await flushMicrotasks();
        expect(core.getState()).toMatchObject({
            completed: false,
            completedBy: null,
            sessionId: 'session-2',
            isConnected: true,
            uploadedFiles: []
        });
        expect(core.getState().deviceLoginUrl).not.toBe('');
        expect(cleared).not.toHaveBeenCalled();
        expect(removed).not.toHaveBeenCalled();

        // The old session stays open for a minute so downloads can finish.
        expect(disconnects()).toEqual([]);
        await vi.advanceTimersByTimeAsync(60000);
        expect(disconnects()).toHaveLength(1);
        expect(disconnects()[0]).toContain('session_id=session-1');

        // The second session completes and reports on its own.
        fakeSignalR.invokeHandler = async () => [uploadFile({ id: 'f2' })];
        await latestConnection().trigger('SessionCompleted', 'session-2', DONE_AT, 'user');
        await flushMicrotasks();
        expect(completions.map((c) => c.sessionId)).toEqual(['session-1', 'session-2']);
        expect(completions[1].files.map((f) => f.id)).toEqual(['f2']);
    });

    it('still reports when a new session starts before the final list arrives', async () => {
        const { core, connection, completions } = await startCore();
        await connection.trigger('FileAdded', uploadFile({ id: 'f1' }));
        const answer = deferred<unknown>();
        fakeSignalR.invokeHandler = () => answer.promise;
        await connection.trigger('SessionCompleted', 'session-1', DONE_AT, 'user');
        fakeSignalR.invokeHandler = async () => [];
        await core.retrySession();
        answer.resolve([uploadFile({ id: 'f1' })]);
        await flushMicrotasks();
        expect(completions).toHaveLength(1);
        expect(completions[0].files.map((f) => f.id)).toEqual(['f1']);
        expect(core.getState()).toMatchObject({ completed: false, sessionId: 'session-2', uploadedFiles: [] });
    });

    it('lets a listener start the next session', async () => {
        const { core, connection } = await startCore();
        fakeSignalR.invokeHandler = async () => [uploadFile({ id: 'f1' })];
        core.on('session-completed', () => void core.retrySession());
        await connection.trigger('SessionCompleted', 'session-1', DONE_AT, 'user');
        fakeSignalR.invokeHandler = async () => [];
        await flushMicrotasks(30);
        expect(core.getState()).toMatchObject({ completed: false, sessionId: 'session-2', isConnected: true });
        expect(latestConnection().stopCount).toBe(0);
    });

    it('treats running out of time with files as completed', async () => {
        const { core, connection, completions, cleared } = await startCore();
        await connection.trigger('FileAdded', uploadFile({ id: 'f1' }));
        fakeSignalR.invokeHandler = () => Promise.reject(new Error('The session files are not available.'));
        await vi.advanceTimersByTimeAsync(SESSION.ttlSeconds * 1000);
        expect(completions).toHaveLength(1);
        expect(completions[0]).toMatchObject({ completedBy: 'expiry' });
        expect(completions[0].files.map((f) => f.id)).toEqual(['f1']);
        expect(core.getState()).toMatchObject({ completed: true, completedBy: 'expiry', retry: false });
        expect(cleared).not.toHaveBeenCalled();
        expect(disconnects()).toHaveLength(1);
        expect(created).toBe(1);
    });

    it('reports the expired session and then starts a new one with autoResession', async () => {
        const { core, connection, completions, cleared } = await startCore({ autoResession: true });
        await connection.trigger('FileAdded', uploadFile({ id: 'f1' }));
        await vi.advanceTimersByTimeAsync(SESSION.ttlSeconds * 1000);
        await flushMicrotasks(30);
        expect(completions.map((c) => c.completedBy)).toEqual(['expiry']);
        expect(cleared).not.toHaveBeenCalled();
        expect(created).toBe(2);
        expect(core.getState()).toMatchObject({ completed: false, sessionId: 'session-2', isConnected: true });
        expect(disconnects()).toHaveLength(1);
    });

    it('keeps the expired message when no files were sent', async () => {
        const { core, completions } = await startCore();
        await vi.advanceTimersByTimeAsync(SESSION.ttlSeconds * 1000);
        expect(completions).toEqual([]);
        expect(core.getState()).toMatchObject({ completed: false, retry: true, retryReason: 'expired' });
    });

    it('keeps the old expiry behaviour with a hub that cannot report completion', async () => {
        const { core, connection, completions, cleared } = await startCore({ newHub: false });
        await connection.trigger('FileAdded', uploadFile({ id: 'f1' }));
        await vi.advanceTimersByTimeAsync(SESSION.ttlSeconds * 1000);
        expect(completions).toEqual([]);
        expect(cleared).toHaveBeenCalledTimes(1);
        expect(core.getState()).toMatchObject({ retry: true, retryReason: 'expired', uploadedFiles: [] });
    });

    it('keeps showing the result after an unmount and remount', async () => {
        const { core, connection, completions } = await startCore();
        fakeSignalR.invokeHandler = async () => [uploadFile({ id: 'f1' })];
        await connection.trigger('SessionCompleted', 'session-1', DONE_AT, 'user');
        await flushMicrotasks();
        core.dispose();
        await vi.advanceTimersByTimeAsync(SESSION.ttlSeconds * 2000);
        await core.start();
        await flushMicrotasks();
        expect(created).toBe(1);
        expect(completions).toHaveLength(1);
        expect(core.getState()).toMatchObject({ completed: true, loading: false });
        expect(fakeSignalR.connections).toHaveLength(1);
    });

    it('leaves files in a connected uploader after completion and "Upload more"', async () => {
        const { core, connection } = await startCore();
        const remove = vi.fn();
        const clear = vi.fn();
        const bridge = connectScanUploadFiles({
            core,
            sink: { add: (_data, source) => `target-${source.id}`, remove, clear },
            buildFile: (blob) => blob
        });
        const original = fetchMock.getMockImplementation();
        fetchMock.mockImplementation(async (input) =>
            String(input).includes('/files/')
                ? ({ ok: true, status: 200, headers: { get: () => null }, blob: async () => new Blob(['x']) } as unknown as Response)
                : original!(input)
        );
        await connection.trigger('FileAdded', uploadFile({ id: 'f1' }));
        await flushMicrotasks(30);
        expect(bridge.forwarded.get('f1')).toBe('target-f1');

        fakeSignalR.invokeHandler = async () => [uploadFile({ id: 'f1' })];
        await connection.trigger('SessionCompleted', 'session-1', DONE_AT, 'user');
        await flushMicrotasks();
        await core.retrySession();
        await flushMicrotasks();
        expect(remove).not.toHaveBeenCalled();
        expect(clear).not.toHaveBeenCalled();
        bridge.disconnect();
    });
});
