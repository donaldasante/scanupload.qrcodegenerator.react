export class ApiError extends Error {
    constructor(
        public status: number,
        public statusText: string,
        public response?: unknown
    ) {
        super(`HTTP ${status}: ${statusText}`);
        this.name = 'ApiError';
    }
}

/**
 * The request never got an HTTP answer (the fetch itself failed). Distinct
 * from a response that arrived but whose body could not be read.
 */
export class NetworkError extends Error {
    constructor(message = 'Network error occurred', options?: { cause?: unknown }) {
        super(message, options);
        this.name = 'NetworkError';
    }
}

export async function postData<T = unknown>(
    url: string,
    data?: Record<string, unknown> | unknown[] | null,
    options?: {
        headers?: Record<string, string>;
        signal?: AbortSignal;
        timeout?: number;
    }
): Promise<T> {
    const controller = new AbortController();
    const signal = controller.signal;

    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    if (options?.timeout) {
        timeoutId = setTimeout(() => controller.abort(), options.timeout);
    }

    const finalSignal = options?.signal || signal;

    try {
        let response: Response;
        try {
            response = await fetch(url, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...options?.headers
                },
                body: data ? JSON.stringify(data) : undefined,
                signal: finalSignal
            });
        } catch (error) {
            if (error instanceof DOMException && error.name === 'AbortError') {
                throw error;
            }
            if (error instanceof Error) {
                console.error('Network error:', error.message);
                throw new NetworkError('Network error occurred', { cause: error });
            }
            throw new Error('Unknown error occurred', { cause: error });
        }

        if (!response.ok) {
            // Read the body once: calling `json()` and then `text()` on the
            // same response throws because the body is already consumed, which
            // used to turn an HTML error page into "Network error occurred".
            let text = '';
            try {
                text = await response.text();
            } catch {
                // An unreadable error body must not hide the HTTP status.
            }

            let errorData: unknown = text;
            if (text) {
                try {
                    errorData = JSON.parse(text);
                } catch {
                    // Not JSON — keep the raw text so the status is preserved.
                }
            }

            throw new ApiError(response.status, response.statusText, errorData);
        }

        // A successful response arrived. If its body cannot be read, that is
        // not a missing HTTP answer; let the caller classify it as unknown.
        const contentType = response.headers.get('content-type');

        if (contentType?.includes('application/json')) {
            return (await response.json()) as T;
        }

        return (await response.text()) as T;
    } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') {
            throw error;
        }
        if (error instanceof ApiError) {
            console.error('API Error:', error.status, error.message);
            throw error;
        }
        if (error instanceof NetworkError) {
            throw error;
        }
        // A response was received but could not be used: keep it distinct from
        // a network failure so it is reported as unknown.
        console.error('Unexpected response error:', error);
        throw new Error('Unknown error occurred', { cause: error });
    } finally {
        if (timeoutId !== undefined) clearTimeout(timeoutId);
    }
}
