/**
 * Server-side Node QR encoder for NSC-EDU-006 join URLs.
 * Replaces optional Python ReportLab subprocess with an audited pure-JS Node library.
 * Accepts only validated http(s) /join?code=NNNNNN URLs derived from PUBLIC_BASE_URL + session code.
 */
import QRCode from 'qrcode';

export const MAX_QR_URL_LENGTH = 512;
export const MAX_QR_BYTES = 128 * 1024;
export const QR_WIDTH = 240;
export const QR_MARGIN = 4;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function validateJoinQrUrl(joinUrl) {
  if (typeof joinUrl !== 'string' || joinUrl.length === 0 || joinUrl.length > MAX_QR_URL_LENGTH) {
    throw new Error('INVALID_QR_URL');
  }
  let parsed;
  try {
    parsed = new URL(joinUrl);
  } catch {
    throw new Error('INVALID_QR_URL');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('INVALID_QR_URL');
  if (parsed.username || parsed.password || parsed.hash) throw new Error('INVALID_QR_URL');
  if (parsed.pathname !== '/join') throw new Error('INVALID_QR_URL');
  const keys = [...parsed.searchParams.keys()];
  const code = parsed.searchParams.get('code');
  if (keys.length !== 1 || keys[0] !== 'code' || !/^\d{6}$/.test(code ?? '')) {
    throw new Error('INVALID_QR_URL');
  }
  return parsed.href;
}

export async function encodeJoinQr(joinUrl, format = 'svg') {
  if (format !== 'svg' && format !== 'png') {
    throw new Error('INVALID_QR_FORMAT');
  }
  const safeUrl = validateJoinQrUrl(joinUrl);
  const options = {
    errorCorrectionLevel: 'M',
    margin: QR_MARGIN,
    width: QR_WIDTH,
    color: { dark: '#000000', light: '#ffffff' },
  };

  if (format === 'svg') {
    const svg = await QRCode.toString(safeUrl, { ...options, type: 'svg' });
    const body = Buffer.from(svg, 'utf8');
    if (body.length === 0 || body.length > MAX_QR_BYTES) {
      throw new Error('QR_TOO_LARGE');
    }
    if (!svg.trimStart().startsWith('<svg') || /<script/i.test(svg)) {
      throw new Error('QR_INVALID_OUTPUT');
    }
    return {
      contentType: 'image/svg+xml; charset=utf-8',
      body,
      headers: {
        'Content-Security-Policy': "default-src 'none'; style-src 'none'; script-src 'none'; sandbox",
      },
    };
  }

  // PNG: use a whole number of pixels per module so the 4-module quiet zone is
  // never shaved by pixel rounding (a fixed 240 px width left 3.99 modules).
  const size = QRCode.create(safeUrl, { errorCorrectionLevel: options.errorCorrectionLevel }).modules.size + 2 * QR_MARGIN;
  const pngWidth = size * Math.max(1, Math.ceil(QR_WIDTH / size));
  const body = await QRCode.toBuffer(safeUrl, { ...options, width: pngWidth, type: 'png' });
  if (!Buffer.isBuffer(body) || body.length < PNG_SIGNATURE.length || body.length > MAX_QR_BYTES) {
    throw new Error('QR_TOO_LARGE');
  }
  if (!body.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
    throw new Error('QR_INVALID_OUTPUT');
  }
  return {
    contentType: 'image/png',
    body,
    headers: {},
  };
}
