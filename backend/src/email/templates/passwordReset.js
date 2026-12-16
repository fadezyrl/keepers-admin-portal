const { BRAND } = require('./welcomeApproval');

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeAttr(value) {
  return escapeHtml(value).replace(/`/g, '');
}

/**
 * @param {{ resetUrl: string, memberName?: string }} data
 */
function buildPasswordResetEmail(data) {
  const resetUrl = String(data.resetUrl || '').trim();
  const memberName = String(data.memberName || '').trim() || 'Adventurer';
  const subject = 'Reset your Keepers Adventures password';

  const text = [
    'Reset your Keepers Adventures password',
    '',
    `Hey ${memberName},`,
    '',
    'We received a request to reset your password. Open this link to choose a new one:',
    resetUrl,
    '',
    'If you did not request this, you can ignore this email.',
    '',
    '— Keepers Adventures',
    'notifications@keepersadventures.com',
  ].join('\n');

  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width" /></head>
<body style="margin:0;padding:0;background:${BRAND.black};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:${BRAND.cream};">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${BRAND.black};padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="100%" style="max-width:560px;background:${BRAND.charcoal};border:1px solid ${BRAND.line};">
        <tr>
          <td style="padding:28px 28px 12px;border-bottom:3px solid ${BRAND.orange};">
            <div style="font-size:12px;letter-spacing:0.18em;text-transform:uppercase;color:${BRAND.orange};font-weight:700;">Keepers Adventures</div>
            <h1 style="margin:12px 0 0;font-size:24px;line-height:1.3;color:${BRAND.cream};font-weight:400;font-family:Georgia,'Times New Roman',serif;">Reset your password</h1>
          </td>
        </tr>
        <tr>
          <td style="padding:24px 28px;">
            <p style="margin:0 0 16px;font-size:16px;line-height:1.6;">Hey ${escapeHtml(memberName)},</p>
            <p style="margin:0 0 24px;font-size:15px;line-height:1.6;color:#E7E5E4;">
              We received a request to reset your Keepers Adventures password. Use the button below to choose a new one.
            </p>
            <p style="margin:0 0 24px;text-align:center;">
              <a href="${escapeAttr(resetUrl)}"
                 style="display:inline-block;background:${BRAND.orange};color:#0a0a0a;text-decoration:none;padding:14px 28px;font-size:13px;letter-spacing:0.12em;text-transform:uppercase;font-weight:700;">
                Reset password
              </a>
            </p>
            <p style="margin:0;font-size:12px;line-height:1.5;color:${BRAND.muted};">
              If the button does not work, paste this link into your browser:<br />
              ${escapeHtml(resetUrl)}
            </p>
            <p style="margin:20px 0 0;font-size:12px;line-height:1.5;color:${BRAND.muted};">
              If you did not request this, you can ignore this email.
            </p>
          </td>
        </tr>
        <tr>
          <td style="padding:16px 28px 24px;border-top:1px solid ${BRAND.line};font-size:11px;color:${BRAND.muted};">
            Sent by Keepers Adventures · notifications@keepersadventures.com
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  return { subject, html, text };
}

module.exports = { buildPasswordResetEmail };
