import QRCode, { type QRCodeErrorCorrectionLevel } from 'qrcode';

/**
 * Generate a QR code as an SVG string using the `qrcode` library.
 * Returns an empty placeholder SVG when `text` is falsy.
 *
 * Use level `H` when the logo covers the centre: at the smaller sizes the
 * logo hides more than the lower levels can recover.
 */
export async function generateQrSvg(
    text: string,
    size = 200,
    errorCorrectionLevel: QRCodeErrorCorrectionLevel = 'L'
): Promise<string> {
    return QRCode.toString(text || 'http://localhost', {
        type: 'svg',
        width: size,
        margin: 2,
        errorCorrectionLevel
    });
}
