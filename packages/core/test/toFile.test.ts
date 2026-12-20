import { afterEach, describe, expect, it, vi } from 'vitest';

import { toFile, type UploadedFile } from '../src/index';

const FILE = { id: 'file-1', name: 'photo.jpg', type: 'image/jpeg', url: 'https://hub.scanupload.test/file/1' } as UploadedFile;

function installDownloadMock() {
    const fetchMock = vi.fn<typeof fetch>(async () => ({ ok: true, status: 200, blob: async () => new Blob(['x']) }) as Response);
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
}

describe('toFile credentials', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('does not send credentials cross-origin by default', async () => {
        const fetchMock = installDownloadMock();
        await toFile(FILE);
        expect(fetchMock.mock.calls[0][1]?.credentials).toBe('same-origin');
    });

    it('lets fetchOptions override the default', async () => {
        const fetchMock = installDownloadMock();
        await toFile(FILE, { fetchOptions: { credentials: 'include' } });
        expect(fetchMock.mock.calls[0][1]?.credentials).toBe('include');
    });
});
