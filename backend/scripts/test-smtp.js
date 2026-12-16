/**
 * Safe SMTP connection / optional send test for EMAIL_PROVIDER=smtp.
 *
 * Usage (from backend/):
 *   node scripts/test-smtp.js
 *   node scripts/test-smtp.js --send you@example.com
 *
 * Never prints SMTP_PASS or full credentials.
 * Does not modify production env or deploy anything.
 */
require('dotenv').config();

const { env } = require('../src/config/env');
const { createSmtpProvider } = require('../src/email/providers/smtpProvider');
const { buildWelcomeApprovalEmail } = require('../src/email/templates/welcomeApproval');

function smtpConfigured() {
  return Boolean(
    (env.smtpHost || '').trim() &&
      (env.smtpUser || '').trim() &&
      (env.smtpPass || '').trim() &&
      (env.emailFrom || '').trim(),
  );
}

function printStatus() {
  console.log('SMTP status (secrets redacted):');
  console.log('  EMAIL_PROVIDER:', env.emailProvider || '(unset)');
  console.log('  host:', env.smtpHost || '(unset)');
  console.log('  port:', env.smtpPort || '(unset)');
  console.log('  userSet:', Boolean((env.smtpUser || '').trim()));
  console.log('  passSet:', Boolean((env.smtpPass || '').trim()));
  console.log('  from:', (env.emailFrom || '').trim() || '(unset)');
}

async function main() {
  const args = process.argv.slice(2);
  const sendIdx = args.indexOf('--send');
  const sendTo = sendIdx >= 0 ? String(args[sendIdx + 1] || '').trim() : '';

  printStatus();

  if (!smtpConfigured()) {
    console.error(
      '\nFAIL: SMTP env incomplete. Set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, EMAIL_FROM',
    );
    process.exitCode = 1;
    return;
  }

  const provider = createSmtpProvider({
    host: env.smtpHost,
    port: env.smtpPort,
    user: env.smtpUser,
    pass: env.smtpPass,
    from: env.emailFrom,
    replyTo: env.emailReplyTo,
  });

  console.log('\nVerifying SMTP connection...');
  const verified = await provider.verify();
  if (!verified.ok) {
    console.error('FAIL:', verified.error || 'verify failed');
    process.exitCode = 1;
    return;
  }
  console.log('OK: SMTP connection and authentication succeeded');

  if (sendIdx >= 0) {
    if (!sendTo || !sendTo.includes('@')) {
      console.error('FAIL: --send requires a recipient email');
      process.exitCode = 1;
      return;
    }
    const domain = sendTo.split('@')[1] || '(unknown)';
    console.log('\nSending branded welcome test (recipient domain only logged)...');
    const content = buildWelcomeApprovalEmail({
      memberName: 'Trail Tester',
      membershipNumber: 'KA-TEST',
      appAccessUrl: env.emailAppAccessUrl,
      logoUrl: env.emailLogoUrl,
    });
    const sent = await provider.send({
      to: sendTo,
      subject: content.subject,
      html: content.html,
      text: content.text,
      replyTo: env.emailReplyTo || undefined,
    });
    if (!sent.accepted) {
      console.error('SEND FAIL:', sent.error || 'unknown');
      console.error('  recipientDomain:', domain);
      process.exitCode = 1;
      return;
    }
    console.log('SEND OK: message accepted by SMTP');
    console.log('  recipientDomain:', domain);
    console.log('  messageId:', sent.messageId || '(none)');
  } else {
    console.log('\nConnection-only test complete. To send a test welcome mail:');
    console.log('  node scripts/test-smtp.js --send you@example.com');
    if (env.emailProvider !== 'smtp') {
      console.log(
        `\nNote: local EMAIL_PROVIDER=${env.emailProvider || 'none'}. Set EMAIL_PROVIDER=smtp for approval-flow sends.`,
      );
    }
  }
}

main().catch((err) => {
  console.error('SMTP test runner error:', err?.message || 'unknown');
  process.exit(1);
});
