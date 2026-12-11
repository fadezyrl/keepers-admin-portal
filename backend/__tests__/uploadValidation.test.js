const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  isAllowedMime,
  validateUploadBuffer,
  ALLOWED_MIME,
} = require('../src/utils/uploadValidation');

describe('uploadValidation (P1.1)', () => {
  it('disallows SVG in the allowlist', () => {
    assert.equal(ALLOWED_MIME.has('image/svg+xml'), false);
    assert.equal(isAllowedMime('image/svg+xml'), false);
    assert.equal(isAllowedMime('image/jpeg'), true);
    assert.equal(isAllowedMime('application/pdf'), true);
  });

  it('rejects SVG by declared MIME without needing sniff', async () => {
    const result = await validateUploadBuffer(
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
      'image/svg+xml',
    );
    assert.equal(result.ok, false);
    assert.equal(result.code, 'SVG_NOT_ALLOWED');
  });

  it('rejects empty buffers', async () => {
    const result = await validateUploadBuffer(Buffer.alloc(0), 'image/jpeg');
    assert.equal(result.ok, false);
    assert.equal(result.code, 'NO_FILE');
  });

  it('accepts a minimal valid JPEG buffer and returns sniffed mime', async () => {
    // Minimal JPEG (SOI + EOI) is too small for file-type; use a tiny real JPEG header
    // with APP0 so file-type can detect image/jpeg.
    const jpeg = Buffer.from([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
      0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
    ]);
    const result = await validateUploadBuffer(jpeg, 'image/jpeg');
    assert.equal(result.ok, true);
    assert.equal(result.mime, 'image/jpeg');
    assert.equal(result.ext, 'jpg');
  });

  it('rejects executable content declared as JPEG', async () => {
    const exeHeader = Buffer.from('MZ\x90\x00This is not an image');
    const result = await validateUploadBuffer(exeHeader, 'image/jpeg');
    assert.equal(result.ok, false);
    assert.ok(
      result.code === 'UNRECOGNIZED_FILE' ||
        result.code === 'INVALID_CONTENT_TYPE',
    );
  });
});
