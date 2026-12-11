/**
 * Content + chat upload MIME allowlist + magic-byte validation (P1.1).
 * SVG is intentionally disallowed after D-SEC-4 inventory found no SVG assets.
 * Chat validation does not broaden the existing CHAT_MIME allowlists.
 */
const FileType = require('file-type');

const ALLOWED_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'application/pdf',
]);

const EXT_BY_MIME = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'application/pdf': 'pdf',
  'audio/mp4': 'm4a',
  'audio/m4a': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/mpeg': 'mp3',
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
};

/** Existing chat allowlists — do not broaden without a product decision. */
const CHAT_MIME = {
  image: new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic']),
  video: new Set(['video/mp4', 'video/quicktime', 'video/webm']),
  voice: new Set([
    'audio/mp4',
    'audio/m4a',
    'audio/x-m4a',
    'audio/aac',
    'audio/mpeg',
    'audio/webm',
    'audio/ogg',
  ]),
};

/** Normalize equivalent audio containers so sniff vs declare mismatches are safe. */
function normalizeChatMime(mime) {
  const m = String(mime || '').toLowerCase();
  if (m === 'audio/m4a' || m === 'audio/x-m4a') return 'audio/mp4';
  return m;
}

function isAllowedMime(mime) {
  return ALLOWED_MIME.has(String(mime || '').toLowerCase());
}

function isChatMimeAllowedForKind(kind, mime) {
  const set = CHAT_MIME[kind];
  if (!set) return false;
  const raw = String(mime || '').toLowerCase();
  if (set.has(raw)) return true;
  const normalized = normalizeChatMime(raw);
  if (set.has(normalized)) return true;
  for (const allowed of set) {
    if (normalizeChatMime(allowed) === normalized) return true;
  }
  return false;
}

function rejectSvg(declared) {
  if (declared === 'image/svg+xml' || declared.includes('svg')) {
    return {
      ok: false,
      code: 'SVG_NOT_ALLOWED',
      message: 'SVG uploads are not allowed',
    };
  }
  return null;
}

/**
 * Validate declared MIME + buffer magic bytes (content / gallery uploads).
 * @returns {Promise<{ ok: true, mime: string, ext: string } | { ok: false, code: string, message: string }>}
 */
async function validateUploadBuffer(buffer, declaredMime) {
  const declared = String(declaredMime || '').toLowerCase();
  const svgReject = rejectSvg(declared);
  if (svgReject) return svgReject;
  if (!isAllowedMime(declared)) {
    return {
      ok: false,
      code: 'INVALID_TYPE',
      message: 'File type not allowed',
    };
  }
  if (!buffer || !Buffer.isBuffer(buffer) || buffer.length === 0) {
    return {
      ok: false,
      code: 'NO_FILE',
      message: 'File is required',
    };
  }

  const detected = await FileType.fromBuffer(buffer);
  if (!detected?.mime) {
    return {
      ok: false,
      code: 'UNRECOGNIZED_FILE',
      message: 'Unable to verify file content type',
    };
  }

  const sniffed = String(detected.mime).toLowerCase();
  if (sniffed === 'image/svg+xml') {
    return {
      ok: false,
      code: 'SVG_NOT_ALLOWED',
      message: 'SVG uploads are not allowed',
    };
  }
  if (!isAllowedMime(sniffed)) {
    return {
      ok: false,
      code: 'INVALID_CONTENT_TYPE',
      message: 'File content type is not allowed',
    };
  }

  // Trust sniffed type over client-declared MIME when both are allowed.
  return {
    ok: true,
    mime: sniffed,
    ext: EXT_BY_MIME[sniffed] || detected.ext || 'bin',
  };
}

/**
 * Chat attachment validation: declared MIME must match kind allowlist,
 * then magic bytes must match an allowed type for that kind.
 * Storage metadata should use the returned sniffed mime.
 * @param {'image'|'video'|'voice'} kind
 * @returns {Promise<{ ok: true, mime: string, ext: string } | { ok: false, code: string, message: string }>}
 */
async function validateChatUploadBuffer(buffer, declaredMime, kind) {
  const declared = String(declaredMime || '').toLowerCase();
  const svgReject = rejectSvg(declared);
  if (svgReject) return svgReject;

  if (!['image', 'video', 'voice'].includes(kind)) {
    return {
      ok: false,
      code: 'INVALID_KIND',
      message: 'kind must be image, video, or voice',
    };
  }
  if (!isChatMimeAllowedForKind(kind, declared)) {
    return {
      ok: false,
      code: 'INVALID_TYPE',
      message: `MIME ${declared} not allowed for ${kind}`,
    };
  }
  if (!buffer || !Buffer.isBuffer(buffer) || buffer.length === 0) {
    return {
      ok: false,
      code: 'NO_FILE',
      message: 'File is required',
    };
  }

  const detected = await FileType.fromBuffer(buffer);
  if (!detected?.mime) {
    return {
      ok: false,
      code: 'UNRECOGNIZED_FILE',
      message: 'Unable to verify file content type',
    };
  }

  const sniffed = String(detected.mime).toLowerCase();
  if (sniffed === 'image/svg+xml' || sniffed.includes('svg')) {
    return {
      ok: false,
      code: 'SVG_NOT_ALLOWED',
      message: 'SVG uploads are not allowed',
    };
  }
  if (!isChatMimeAllowedForKind(kind, sniffed)) {
    return {
      ok: false,
      code: 'INVALID_CONTENT_TYPE',
      message: `File content type ${sniffed} is not allowed for ${kind}`,
    };
  }

  const mime = normalizeChatMime(sniffed);
  return {
    ok: true,
    mime: CHAT_MIME[kind].has(sniffed) ? sniffed : mime,
    ext: EXT_BY_MIME[sniffed] || EXT_BY_MIME[mime] || detected.ext || 'bin',
  };
}

module.exports = {
  ALLOWED_MIME,
  EXT_BY_MIME,
  CHAT_MIME,
  isAllowedMime,
  isChatMimeAllowedForKind,
  normalizeChatMime,
  validateUploadBuffer,
  validateChatUploadBuffer,
};
