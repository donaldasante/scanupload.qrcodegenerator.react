<script module lang="ts">
    import type { QrCodeGeneratorCore, ScanUploadCompletion, ScanUploadFileOrigin, UploadedFile } from '@scanupload/qr-code-generator-core';

    export interface QrCodeGeneratorProps {
        sessionUrl: string;
        /**
         * Optional client identifier (tenant / app GUID). Forwarded to the
         * session-create endpoint as `X-Client-Id` so the hub can scope
         * audit, rate-limits, and per-client rules.
         */
        clientId?: string;
        showHeader?: boolean;
        header?: string;
        showLogo?: boolean;
        clickQrCodeToReload?: boolean;
        filePreviewMode?: 'list' | 'grid';
        size?: 'small' | 'medium' | 'large' | 'xlarge';
        /** Automatically replace an expired session. Default: false. */
        autoResession?: boolean;
        /**
         * Show a "Download all files" button beneath the file previews. When
         * clicked, it fetches every `UploadedFile.url` the SignalR hub has
         * surfaced and triggers a browser save for each. Default: false.
         */
        showDownloadButton?: boolean;
        /**
         * Render the list of files received from the phone inside the widget.
         *
         * Set to `false` when something else already renders them — most commonly
         * an Uppy Dashboard fed by `@scanupload/qr-code-generator-uppy` — so the
         * same files are not shown twice. `filePreviewMode` and
         * `showDownloadButton` are independent of this. Default: `true`.
         */
        showFilePreviews?: boolean;
        /**
         * Bind to an existing core instead of creating one, so this widget shares
         * a single ScanUpload session with whatever already owns that core — most
         * commonly the core exposed by the ScanUpload Uppy plugin.
         *
         * The injected core is configured and disposed by its owner, so
         * `sessionUrl`, `clientId` and `autoResession` are ignored while it is set.
         */
        core?: QrCodeGeneratorCore | null;
        /**
         * Called for every file the hub is holding for this session — including
         * files that were already there when this client connected.
         *
         * Useful for routing files somewhere other than this widget: an uploader,
         * an application-owned list, or analytics. Pair it with `showFilePreviews`
         * set to `false` to render them elsewhere. `origin` is `'restored'` when
         * the file was found during a resync; a restored file may be one this
         * client has never seen, so use `file.id` to detect duplicates.
         */
        onFileAvailable?: (file: UploadedFile, origin: ScanUploadFileOrigin) => void;
        /** Called when the hub drops a single file. Not called for a full clear. */
        onFileRemoved?: (file: UploadedFile) => void;
        /** Called when every file is cleared at once: a session reset, or the session ending. */
        onFilesCleared?: (files: readonly UploadedFile[]) => void;
        /**
         * Called once when the session is finished: the user tapped Done on the phone,
         * your server finished it through the API, or it ran out of time with files in
         * it. No more files can arrive, so this is the moment to move on.
         */
        onComplete?: (completion: ScanUploadCompletion) => void;
    }
</script>

<script lang="ts">
    import { COMPLETED_MESSAGE, UPLOAD_MORE_LABEL, getRetryMessage } from '@scanupload/qr-code-generator-core';
    import { createQrCodeController } from './useQrCodeCore';
    import { generateQrSvg } from './qrcode';
    import { REDO_SVG } from './icons';
    import Logo from './components/Logo.svelte';
    import DocumentPreviewer from './components/DocumentPreviewer.svelte';
    import FileList from './components/FileList.svelte';
    import DownloadButton from './DownloadButton.svelte';

    let {
        sessionUrl,
        clientId,
        showHeader = false,
        header = '',
        showLogo = true,
        clickQrCodeToReload = false,
        filePreviewMode = 'grid',
        size = 'large',
        autoResession = false,
        showDownloadButton = false,
        showFilePreviews = true,
        core = null,
        onFileAvailable,
        onFileRemoved,
        onFilesCleared,
        onComplete
    }: QrCodeGeneratorProps = $props();

    // The controller is intentionally constructed once with the initial
    // `sessionUrl` / `clientId`. The `$effect` below pushes runtime prop
    // changes into the controller via `setOptions`, so subsequent changes
    // to these props take effect — see `QrCodeCoreController.setOptions`.
    // svelte-ignore state_referenced_locally
    const controller = createQrCodeController({
        sessionUrl,
        clientId,
        autoResession,
        core,
        // Deferred through a closure so a parent that swaps a handler later is
        // still routed to the live one.
        onFileAvailable: (file, origin) => onFileAvailable?.(file, origin),
        onFileRemoved: (file) => onFileRemoved?.(file),
        onFilesCleared: (files) => onFilesCleared?.(files),
        onComplete: (completion) => onComplete?.(completion)
    });
    const coreState = controller.state;

    // Push runtime endpoint changes into the core, mirroring the React/Vue adapters.
    $effect(() => {
        void controller.setOptions({ sessionUrl, clientId });
    });

    // Regenerate the QR SVG whenever the device login URL changes.
    let qrSvg = $state('');
    $effect(() => {
        const url = $coreState.deviceLoginUrl || 'http://localhost';
        generateQrSvg(url, 200, showLogo ? 'H' : 'L').then((svg) => (qrSvg = svg));
    });

    const onQrClick = () => {
        if (clickQrCodeToReload) {
            void controller.retrySession();
        }
    };
</script>

<section class="sqg-root" data-size={size}>
    {#if $coreState.loading}
        <div class="sqg-overlay">
            <div class="sqg-loading-content">
                <div class="sqg-spinner"></div>
                <p class="sqg-loading-text">Loading...</p>
            </div>
        </div>
    {/if}
    {#if !$coreState.loading && $coreState.retry}
        <div class="sqg-overlay">
            <div class="sqg-error-content">
                <p class="sqg-error-text" role="alert">{getRetryMessage($coreState)}</p>
                <button class="sqg-retry-btn" aria-label="Try again" onclick={() => controller.retrySession()}>{@html REDO_SVG}</button>
            </div>
        </div>
    {/if}
    <div class="sqg-content">
        {#if showHeader}
            <header class="sqg-header">
                <h1 class="sqg-header-title">{header}</h1>
            </header>
        {/if}
        {#if $coreState.completed}
            <div class="sqg-qr-wrapper sqg-complete" role="status">
                <svg class="sqg-complete-icon" viewBox="0 0 24 24" aria-hidden="true">
                    <circle cx="12" cy="12" r="11" fill="currentColor" />
                    <path d="M7 12.5l3.5 3.5L17 9" fill="none" stroke="#fff" />
                </svg>
                <p class="sqg-complete-text">{COMPLETED_MESSAGE}</p>
            </div>
            <div class="sqg-reload-section">
                <button class="sqg-reload-btn" onclick={() => controller.retrySession()}>{UPLOAD_MORE_LABEL}</button>
            </div>
        {:else}
            <div
                aria-label="QR Code for file upload"
                class="sqg-qr-wrapper"
                style={clickQrCodeToReload ? 'cursor: pointer' : undefined}
                onclick={onQrClick}
                role="button"
                tabindex="0"
                onkeydown={(e) => {
                    if (clickQrCodeToReload && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault();
                        void controller.retrySession();
                    }
                }}
            >
                <div class="sqg-qr-inner">
                    <div class="sqg-qr-svg">{@html qrSvg}</div>
                    {#if showLogo}
                        <div class="sqg-logo-overlay">
                            <Logo isConnected={$coreState.isConnected} />
                        </div>
                    {/if}
                </div>
                <p class="sqg-sr-only">QR Code that allows uploads from {$coreState.deviceLoginUrl}</p>
            </div>
            {#if !clickQrCodeToReload}
                <div class="sqg-reload-section">
                    <button class="sqg-reload-btn" onclick={() => controller.retrySession()}>
                        {@html REDO_SVG} <span>Reload</span>
                    </button>
                </div>
            {:else}
                <div class="sqg-reload-section">
                    <p class="sqg-hint-text">Click QR code to reload</p>
                </div>
            {/if}
        {/if}
        {#if showFilePreviews}
            <div class="sqg-file-container">
                {#if filePreviewMode === 'grid'}
                    {#each $coreState.uploadedFiles as file (file.id)}
                        <DocumentPreviewer {file} />
                    {/each}
                {:else}
                    <FileList files={$coreState.uploadedFiles} />
                {/if}
            </div>
        {/if}
        {#if showDownloadButton}
            <DownloadButton core={controller.core} />
        {/if}
    </div>
</section>
