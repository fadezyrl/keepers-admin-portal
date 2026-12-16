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
 * @param {{ verifyUrl: string, otp?: string|null }} data
 */
function buildAccountDeletionVerifyEmail(data) {
  const verifyUrl = String(data.verifyUrl || '').trim();
  const otp = data.otp ? String(data.otp).trim() : null;
  const subject = 'Confirm Keepers Adventures account deletion';

  const textLines = [
    'Confirm Keepers Adventures account deletion',
    '',
    'We received a request to delete a Keepers Adventures account for this email.',
    'Open this link to confirm (expires in 24 hours):',
    verifyUrl,
  ];
  if (otp) {
    textLines.push('', `Or enter this verification code: ${otp}`);
  }
  textLines.push(
    '',
    'If you did not request this, ignore this email — your account will stay active.',
    '',
    '— Keepers Adventures',
    'notifications@keepersadventures.com',
  );

  const otpBlock = otp
    ? `<p style="margin:20px 0 0;font-size:15px;line-height:1.6;color:#E7E5E4;">
         Or enter this verification code:<br />
         <strong style="font-size:22px;letter-spacing:0.2em;color:${BRAND.cream};">${escapeHtml(otp)}</strong>
       </p>`
    : '';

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
            <h1 style="margin:12px 0 0;font-size:24px;line-height:1.3;color:${BRAND.cream};font-weight:400;font-family:Georgia,'Times New Roman',serif;">Confirm account deletion</h1>
          </td>
        </tr>
        <tr>
          <td style="padding:24px 28px;">
            <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#E7E5E4;">
              We received a request to permanently delete a Keepers Adventures account for this email address.
            </p>
            <p style="margin:0 0 24px;text-align:center;">
              <a href="${escapeAttr(verifyUrl)}"
                 style="display:inline-block;background:${BRAND.orange};color:#0a0a0a;text-decoration:none;padding:14px 28px;font-size:13px;letter-spacing:0.12em;text-transform:uppercase;font-weight:700;">
                Confirm deletion
              </a>
            </p>
            ${otpBlock}
            <p style="margin:20px 0 0;font-size:12px;line-height:1.5;color:${BRAND.muted};">
              This link expires in 24 hours. If you did not request deletion, ignore this email.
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

  return { subject, html, text: textLines.join('\n') };
}

module.exports = { buildAccountDeletionVerifyEmail };
