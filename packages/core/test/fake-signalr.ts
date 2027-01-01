/**
 * Minimal stand-in for `@microsoft/signalr`, controlled by each test.
 *
 * The real package opens network connections; this fake records the handlers
 * the core registers and lets a test fire reconnecting / reconnected / close
 * and answer each `invoke` however it likes (including delayed or rejected).
 */

type Handler = (...args: unknown[]) => unknown;
export type InvokeHandler = (connection: FakeHubConnection, method: string, ...args: unknown[]) => Promise<unknown>;

export enum HttpTransportType {
    WebSockets = 1,
    LongPolling = 4
}

export enum LogLevel {
    Trace = 0,
    Debug = 1,
    Information = 2,
    Warning = 3,
    Error = 4,
    Critical = 5,
    None = 6
}

/** What a hub without `GetSessionState` answers. */
const olderHub = (): Promise<unknown> => Promise.reject(new Error('Method does not exist.'));

export const fakeSignalR = {
    connections: [] as FakeHubConnection[],
    invokeHandler: (() => Promise.resolve([])) as InvokeHandler,
    /** Answers `GetSessionState`, kept apart so `invokeHandler` only sees file requests. */
    stateHandler: olderHub as () => Promise<unknown>,
    nextStartError: null as Error | null,
    reset(): void {
        this.connections = [];
        this.invokeHandler = () => Promise.resolve([]);
        this.stateHandler = olderHub;
        this.nextStartError = null;
    }
};

export class FakeHubConnection {
    readonly handlers = new Map<string, Handler[]>();
    readonly reconnectingHandlers: Array<(error?: Error) => unknown> = [];
    readonly reconnectedHandlers: Array<(connectionId?: string) => unknown> = [];
    readonly closeHandlers: Array<(error?: Error) => unknown> = [];
    startCount = 0;
    stopCount = 0;
    startError: Error | null = null;
    invokes: Array<{ method: string; args: unknown[] }> = [];
    serverTimeoutInMilliseconds?: number;
    keepAliveIntervalInMilliseconds?: number;

    on(methodName: string, handler: Handler): this {
        const list = this.handlers.get(methodName) ?? [];
        list.push(handler);
        this.handlers.set(methodName, list);
        return this;
    }

    onreconnecting(handler: (error?: Error) => unknown): this {
        this.reconnectingHandlers.push(handler);
        return this;
    }

    onreconnected(handler: (connectionId?: string) => unknown): this {
        this.reconnectedHandlers.push(handler);
        return this;
    }

    onclose(handler: (error?: Error) => unknown): this {
        this.closeHandlers.push(handler);
        return this;
    }

    async start(): Promise<void> {
        this.startCount += 1;
        if (this.startError) throw this.startError;
    }

    async stop(): Promise<void> {
        this.stopCount += 1;
        // Matches SignalR: stopping a started connection raises `onclose`.
        this.triggerClose();
    }

    async invoke<T = unknown>(methodName: string, ...args: unknown[]): Promise<T> {
        this.invokes.push({ method: methodName, args });
        if (methodName === 'GetSessionState') return (await fakeSignalR.stateHandler()) as T;
        return (await fakeSignalR.invokeHandler(this, methodName, ...args)) as T;
    }

    /** Fires a hub handler (`FileAdded`, `FileProgress`, ...). */
    async trigger(methodName: string, ...args: unknown[]): Promise<void> {
        for (const handler of this.handlers.get(methodName) ?? []) {
            await handler(...args);
        }
    }

    async triggerReconnected(connectionId = 'connection-1'): Promise<void> {
        for (const handler of this.reconnectedHandlers) {
            await handler(connectionId);
        }
    }

    triggerReconnecting(error?: Error): void {
        for (const handler of this.reconnectingHandlers) {
            handler(error);
        }
    }

    triggerClose(error?: Error): void {
        for (const handler of this.closeHandlers) {
            handler(error);
        }
    }
}

export class HubConnectionBuilder {
    withUrl(): this {
        return this;
    }

    configureLogging(): this {
        return this;
    }

    withAutomaticReconnect(): this {
        return this;
    }

    build(): FakeHubConnection {
        const connection = new FakeHubConnection();
        connection.startError = fakeSignalR.nextStartError;
        fakeSignalR.nextStartError = null;
        fakeSignalR.connections.push(connection);
        return connection;
    }
}
