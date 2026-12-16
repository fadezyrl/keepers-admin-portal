const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { buildPasswordResetEmail } = require('../src/email/templates/passwordReset');
const { buildSignupReceivedEmail } = require('../src/email/templates/signupReceived');
const {
  buildAccountDeletionVerifyEmail,
} = require('../src/email/templates/accountDeletionVerify');

describe('auth transactional email templates', () => {
  it('password reset includes CTA and notifications@ footer', () => {
    const mail = buildPasswordResetEmail({
      resetUrl: 'https://example.com/reset?token=abc',
      memberName: 'Alex',
    });
    assert.match(mail.subject, /password/i);
    assert.match(mail.html, /https:\/\/example\.com\/reset\?token=abc/);
    assert.match(mail.html, /notifications@keepersadventures\.com/);
    assert.match(mail.text, /Alex/);
  });

  it('signup received states pending approval', () => {
    const mail = buildSignupReceivedEmail({ memberName: 'Sam' });
    assert.match(mail.subject, /application|received/i);
    assert.match(mail.html, /pending Admin approval/i);
    assert.match(mail.html, /notifications@keepersadventures\.com/);
  });

  it('account deletion verify includes link and optional OTP', () => {
    const mail = buildAccountDeletionVerifyEmail({
      verifyUrl: 'https://example.com/delete-account/verify?token=xyz',
      otp: '123456',
    });
    assert.match(mail.subject, /deletion/i);
    assert.match(mail.html, /token=xyz/);
    assert.match(mail.html, /123456/);
    assert.match(mail.text, /123456/);
  });
});
