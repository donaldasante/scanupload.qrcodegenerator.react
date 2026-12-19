import { vi } from 'vitest';
import { QrCodeGeneratorCore } from '../src/QrCodeGeneratorCore';
import type { QrCodeGeneratorCoreOptions, SessionResponse, UploadedFile } from '../src/index';
import { fakeSignalR, type FakeHubConnection } from './fake-signalr';

export const SESSION: SessionResponse = {
    sessionId: 'session-1',
    deviceLoginUrl: 'https://scanupload.test/upload/abc',
    hubUrl: 'https://hub.scanupload.test/hubs/upload',
    ttlSeconds: 600
};

export function jsonResponse(body: unknown, status = 200, statusText = 'OK'): Response {
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    return {
        ok: status >= 200 && status < 300,
        status,
        statusText,
        headers: {
            get: (name: string) => (name.toLowerCase() === 'content-type' ? 'application/json' : null)
        },
        text: async () => text,
        json: async () => JSON.parse(text)
    } as unknown as Response;
}

export function htmlResponse(body: string, status = 502, statusText = 'Bad Gateway'): Response {
    return {
        ok: status >= 200 && status < 300,
        status,
        statusText,
        headers: {
            get: (name: string) => (name.toLowerCase() === 'content-type' ? 'text/html' : null)
        },
        text: async () => body,
        json: async () => {
            throw new SyntaxError('Unexpected token < in JSON');
        }
    } as unknown as Response;
}

export type SessionResponder = () => Response | Promise<Response>;

/**
 * Installs a fake `fetch`: every session create goes to `sessionResponder`,
 * and disconnect requests succeed quietly.
 */
export function installFetchMock(sessionResponder?: SessionResponder) {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes('/disconnect')) {
            return jsonResponse({});
        }
        if (sessionResponder) return sessionResponder();
        return jsonResponse(SESSION);
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
}

export function createCore(options: Partial<QrCodeGeneratorCoreOptions> = {}): QrCodeGeneratorCore {
    return new QrCodeGeneratorCore({
        sessionUrl: 'https://hub.scanupload.test/api/v2/front-end/session',
        storage: {
            getItem: () => undefined,
            setItem: () => undefined
        },
        ...options
    });
}

export async function flushMicrotasks(rounds = 8): Promise<void> {
    for (let i = 0; i < rounds; i += 1) {
        await Promise.resolve();
    }
}

export interface Deferred<T> {
    promise: Promise<T>;
    resolve: (value: T) => void;
    reject: (reason?: unknown) => void;
}

export function deferred<T>(): Deferred<T> {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

export function uploadFile(extra: Partial<UploadedFile> = {}): UploadedFile {
    return {
        id: extra.id ?? 'file-1',
        name: extra.name ?? 'photo.jpg',
        size: 1234,
        type: 'image/jpeg',
        progress: extra.progress ?? 100,
        status: extra.status ?? 'success',
        url: extra.url ?? 'https://hub.scanupload.test/files/file-1',
        ...(extra.thumbnailBase64 !== undefined ? { thumbnailBase64: extra.thumbnailBase64 } : {})
    };
}

export function latestConnection(): FakeHubConnection {
    const connection = fakeSignalR.connections[fakeSignalR.connections.length - 1];
    if (!connection) throw new Error('No fake SignalR connection was created');
    return connection;
}
