const { BRAND } = require('./welcomeApproval');

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * @param {{ memberName?: string }} data
 */
function buildSignupReceivedEmail(data) {
  const memberName = String(data.memberName || '').trim() || 'Adventurer';
  const subject = 'We received your Keepers Adventures application';

  const text = [
    'Keepers Adventures — registration received',
    '',
    `Hey ${memberName},`,
    '',
    'Thanks for signing up. Your membership application is pending Admin approval.',
    'You will receive another email from us once your membership is approved.',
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
            <h1 style="margin:12px 0 0;font-size:24px;line-height:1.3;color:${BRAND.cream};font-weight:400;font-family:Georgia,'Times New Roman',serif;">Application received</h1>
          </td>
        </tr>
        <tr>
          <td style="padding:24px 28px;">
            <p style="margin:0 0 16px;font-size:16px;line-height:1.6;">Hey ${escapeHtml(memberName)},</p>
            <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#E7E5E4;">
              Thanks for signing up for Keepers Adventures. Your membership application is
              <strong style="color:${BRAND.orange};">pending Admin approval</strong>.
            </p>
            <p style="margin:0;font-size:15px;line-height:1.6;color:#E7E5E4;">
              You will get another email from <strong>notifications@keepersadventures.com</strong> once you are approved and can sign in.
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

module.exports = { buildSignupReceivedEmail };
