import type { QrCodeGeneratorState, ScanUploadRetryReason } from './types';

const RETRY_MESSAGES: Record<ScanUploadRetryReason, string> = {
    'too-many-sessions': 'Too many uploads are open on this site right now. Try again in a few minutes.',
    'rate-limited': 'Too many attempts. Wait a moment, then try again.',
    'origin-not-allowed': 'This website is not allowed to start uploads. Please contact the site owner.',
    unavailable: 'Uploads are not available on this website. Please contact the site owner.',
    expired: 'This code has expired. Get a new one to continue.',
    ended: 'This upload session has ended. Start a new one to continue.',
    connection: 'Could not connect. Check your internet connection and try again.',
    unknown: 'Could not start an upload session. Please try again.'
};

const DEFAULT_RETRY_MESSAGE = RETRY_MESSAGES.unknown;

/**
 * User-facing text for the widget's retry overlay, chosen from
 * `state.retryReason`. Never returns the server's `detail` text, which can
 * contain customer identifiers.
 */
export function getRetryMessage(state: Pick<QrCodeGeneratorState, 'retryReason'> | null | undefined): string {
    const reason = state?.retryReason;
    return (reason && RETRY_MESSAGES[reason]) || DEFAULT_RETRY_MESSAGE;
}
