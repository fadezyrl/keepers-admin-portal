const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  CHAT_MIME,
  isChatMimeAllowedForKind,
  validateChatUploadBuffer,
} = require('../src/utils/uploadValidation');

const jpeg = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
  0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
]);

describe('chat upload magic-byte validation (P1.1)', () => {
  it('keeps existing chat MIME allowlists without broadening', () => {
    assert.equal(CHAT_MIME.image.has('image/jpeg'), true);
    assert.equal(CHAT_MIME.image.has('image/svg+xml'), false);
    assert.equal(CHAT_MIME.video.has('video/mp4'), true);
    assert.equal(CHAT_MIME.voice.has('audio/webm'), true);
    assert.equal(CHAT_MIME.voice.has('video/webm'), false);
    assert.equal(isChatMimeAllowedForKind('voice', 'audio/m4a'), true);
    assert.equal(isChatMimeAllowedForKind('voice', 'audio/mp4'), true);
  });

  it('accepts a valid JPEG declared as image/jpeg for kind image', async () => {
    const result = await validateChatUploadBuffer(jpeg, 'image/jpeg', 'image');
    assert.equal(result.ok, true);
    assert.equal(result.mime, 'image/jpeg');
    assert.equal(result.ext, 'jpg');
  });

  it('rejects SVG by declared MIME for chat image', async () => {
    const result = await validateChatUploadBuffer(
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
      'image/svg+xml',
      'image',
    );
    assert.equal(result.ok, false);
    assert.equal(result.code, 'SVG_NOT_ALLOWED');
  });

  it('rejects MIME not allowed for the attachment kind', async () => {
    const result = await validateChatUploadBuffer(jpeg, 'image/jpeg', 'voice');
    assert.equal(result.ok, false);
    assert.equal(result.code, 'INVALID_TYPE');
  });

  it('rejects executable content declared as a chat JPEG', async () => {
    const exeHeader = Buffer.from('MZ\x90\x00This is not an image');
    const result = await validateChatUploadBuffer(exeHeader, 'image/jpeg', 'image');
    assert.equal(result.ok, false);
    assert.ok(
      result.code === 'UNRECOGNIZED_FILE' ||
        result.code === 'INVALID_CONTENT_TYPE',
    );
  });

  it('rejects JPEG bytes when declared as video/mp4', async () => {
    const result = await validateChatUploadBuffer(jpeg, 'video/mp4', 'video');
    assert.equal(result.ok, false);
    assert.ok(
      result.code === 'INVALID_CONTENT_TYPE' ||
        result.code === 'UNRECOGNIZED_FILE',
    );
  });

  it('rejects empty chat buffers', async () => {
    const result = await validateChatUploadBuffer(
      Buffer.alloc(0),
      'image/jpeg',
      'image',
    );
    assert.equal(result.ok, false);
    assert.equal(result.code, 'NO_FILE');
  });
});
