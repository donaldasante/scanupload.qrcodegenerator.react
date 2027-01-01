import {
    ChangeDetectionStrategy,
    Component,
    effect,
    Injector,
    Input,
    OnChanges,
    OnDestroy,
    OnInit,
    signal,
    SimpleChanges
} from '@angular/core';
import { DomSanitizer, type SafeHtml } from '@angular/platform-browser';
import { COMPLETED_MESSAGE, UPLOAD_MORE_LABEL, getRetryMessage } from '@scanupload/qr-code-generator-core';
import type { QrCodeGeneratorCore, ScanUploadCompletion, ScanUploadFileOrigin, UploadedFile } from '@scanupload/qr-code-generator-core';
import { LogoComponent } from './components/logo.component';
import { DocumentPreviewerComponent } from './components/document-previewer.component';
import { FileListComponent } from './components/file-list.component';
import { DownloadButtonComponent } from './components/download-button.component';
import { useQrCodeCore, type QrCodeCoreController } from './use-qr-code-core';
import { generateQrSvg } from './qrcode';
import { REDO_SVG } from './icons';

export type FilePreviewMode = 'list' | 'grid';
export type QrCodeSize = 'small' | 'medium' | 'large' | 'xlarge';

@Component({
    selector: 'sqg-qr-code-generator',
    standalone: true,
    imports: [LogoComponent, DocumentPreviewerComponent, FileListComponent, DownloadButtonComponent],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
        <section class="sqg-root" [attr.data-size]="size">
            @if (controller && controller.state().loading) {
                <div class="sqg-overlay">
                    <div class="sqg-loading-content">
                        <div class="sqg-spinner"></div>
                        <p class="sqg-loading-text">Loading...</p>
                    </div>
                </div>
            }
            @if (controller && !controller.state().loading && controller.state().retry) {
                <div class="sqg-overlay">
                    <div class="sqg-error-content">
                        <p class="sqg-error-text" role="alert">{{ getRetryMessage(controller.state()) }}</p>
                        <button class="sqg-retry-btn" aria-label="Try again" [innerHTML]="redoIcon" (click)="retry()"></button>
                    </div>
                </div>
            }
            <div class="sqg-content">
                @if (showHeader) {
                    <header class="sqg-header">
                        <h1 class="sqg-header-title">{{ header }}</h1>
                    </header>
                }
                @if (controller?.state()?.completed) {
                    <div class="sqg-qr-wrapper sqg-complete" role="status">
                        <svg class="sqg-complete-icon" viewBox="0 0 24 24" aria-hidden="true">
                            <circle cx="12" cy="12" r="11" fill="currentColor" />
                            <path d="M7 12.5l3.5 3.5L17 9" fill="none" stroke="#fff" />
                        </svg>
                        <p class="sqg-complete-text">{{ completedMessage }}</p>
                    </div>
                    <div class="sqg-reload-section">
                        <button class="sqg-reload-btn" (click)="retry()">{{ uploadMoreLabel }}</button>
                    </div>
                } @else {
                    <div
                        aria-label="QR Code for file upload"
                        class="sqg-qr-wrapper"
                        [style.cursor]="clickQrCodeToReload ? 'pointer' : null"
                        (click)="onQrClick()"
                    >
                        <div class="sqg-qr-inner">
                            <div class="sqg-qr-svg" [innerHTML]="qrSvg()"></div>
                            @if (showLogo) {
                                <div class="sqg-logo-overlay">
                                    <sqg-logo [isConnected]="controller?.state()?.isConnected ?? false"></sqg-logo>
                                </div>
                            }
                        </div>
                        <p class="sqg-sr-only">QR Code that allows uploads from {{ controller?.state()?.deviceLoginUrl }}</p>
                    </div>
                    @if (!clickQrCodeToReload) {
                        <div class="sqg-reload-section">
                            <button class="sqg-reload-btn" (click)="retry()"><span [innerHTML]="redoIcon"></span> <span>Reload</span></button>
                        </div>
                    } @else {
                        <div class="sqg-reload-section">
                            <p class="sqg-hint-text">Click QR code to reload</p>
                        </div>
                    }
                }
                @if (showFilePreviews) {
                    <div class="sqg-file-container">
                        @if (filePreviewMode === 'grid') {
                            @for (file of controller?.state()?.uploadedFiles ?? []; track file.id) {
                                <sqg-document-previewer [file]="file"></sqg-document-previewer>
                            }
                        } @else {
                            <sqg-file-list [files]="controller?.state()?.uploadedFiles ?? []"></sqg-file-list>
                        }
                    </div>
                }
                @if (showDownloadButton) {
                    <sqg-download-button [core]="controller?.core"></sqg-download-button>
                }
            </div>
        </section>
    `
})
export class QrCodeGeneratorComponent implements OnInit, OnChanges, OnDestroy {
    @Input({ required: true }) sessionUrl!: string;
    @Input() clientId?: string;
    @Input() showHeader = false;
    @Input() header = '';
    @Input() showLogo = true;
    @Input() clickQrCodeToReload = false;
    @Input() filePreviewMode: FilePreviewMode = 'grid';
    @Input() size: QrCodeSize = 'large';
    /** Automatically replace an expired session. Default: false. */
    @Input() autoResession = false;
    @Input() showDownloadButton = false;
    /**
     * Render the list of files received from the phone inside the widget.
     *
     * Set to `false` when something else already renders them — most commonly an
     * Uppy Dashboard fed by `@scanupload/qr-code-generator-uppy` — so the same
     * files are not shown twice. `filePreviewMode` and `showDownloadButton` are
     * independent of this. Default: `true`.
     */
    @Input() showFilePreviews = true;
    /**
     * Bind to an existing core instead of creating one, so this widget shares a
     * single ScanUpload session with whatever already owns that core — most
     * commonly the core exposed by the ScanUpload Uppy plugin.
     *
     * The injected core is configured and disposed by its owner, so
     * `sessionUrl`, `clientId` and `autoResession` are ignored while it is set.
     */
    @Input() core?: QrCodeGeneratorCore | null;
    /**
     * Called for every file the hub is holding for this session — including
     * files that were already there when this client connected.
     *
     * Useful for routing files somewhere other than this widget: an uploader, an
     * application-owned list, or analytics. Pair it with `showFilePreviews` set
     * to `false` to render them elsewhere. `origin` is `'restored'` when the file
     * was found during a resync; a restored file may be one this client has
     * never seen, so use `file.id` to detect duplicates.
     */
    @Input() onFileAvailable?: (file: UploadedFile, origin: ScanUploadFileOrigin) => void;
    /** Called when the hub drops a single file. Not called for a full clear. */
    @Input() onFileRemoved?: (file: UploadedFile) => void;
    /** Called when every file is cleared at once: a session reset, or the session ending. */
    @Input() onFilesCleared?: (files: readonly UploadedFile[]) => void;
    /**
     * Called once when the session is finished: the user tapped Done on the phone,
     * your server finished it through the API, or it ran out of time with files in
     * it. No more files can arrive, so this is the moment to move on.
     */
    @Input() onComplete?: (completion: ScanUploadCompletion) => void;

    protected controller?: QrCodeCoreController;
    protected readonly qrSvg = signal<SafeHtml>('');
    /** Mirrors `showLogo` so toggling it regenerates the QR code. */
    private readonly logoShown = signal(true);
    protected readonly redoIcon: SafeHtml;
    protected readonly getRetryMessage = getRetryMessage;
    protected readonly completedMessage = COMPLETED_MESSAGE;
    protected readonly uploadMoreLabel = UPLOAD_MORE_LABEL;

    constructor(
        private readonly sanitizer: DomSanitizer,
        private readonly injector: Injector
    ) {
        this.redoIcon = sanitizer.bypassSecurityTrustHtml(REDO_SVG);
    }

    ngOnInit(): void {
        this.controller = useQrCodeCore({
            sessionUrl: this.sessionUrl,
            clientId: this.clientId,
            autoResession: this.autoResession,
            core: this.core,
            // Routed through `this` so an input bound after `ngOnInit` still
            // reaches the live handler.
            onFileAvailable: (file, origin) => this.onFileAvailable?.(file, origin),
            onFileRemoved: (file) => this.onFileRemoved?.(file),
            onFilesCleared: (files) => this.onFilesCleared?.(files),
            onComplete: (completion) => this.onComplete?.(completion)
        });
        this.controller.start();

        // Regenerate the QR SVG whenever the device login URL or `showLogo` changes.
        effect(
            () => {
                const url = this.controller?.state().deviceLoginUrl || 'http://localhost';
                generateQrSvg(url, 200, this.logoShown() ? 'H' : 'L')
                    .then((svg) => this.qrSvg.set(this.sanitizer.bypassSecurityTrustHtml(svg)))
                    .catch(() => undefined);
            },
            { injector: this.injector }
        );
    }

    ngOnChanges(changes: SimpleChanges): void {
        if (changes['showLogo']) {
            this.logoShown.set(this.showLogo);
        }
        if (this.controller && (changes['sessionUrl'] || changes['clientId'])) {
            void this.controller.setOptions({
                sessionUrl: this.sessionUrl,
                clientId: this.clientId
            });
        }
    }

    ngOnDestroy(): void {
        this.controller?.dispose();
    }

    protected retry(): void {
        void this.controller?.retrySession();
    }

    protected onQrClick(): void {
        if (this.clickQrCodeToReload) {
            void this.controller?.retrySession();
        }
    }
}
