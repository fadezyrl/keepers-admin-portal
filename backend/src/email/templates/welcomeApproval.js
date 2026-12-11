/**
 * Premium Keepers Adventures welcome email (HTML + plain text).
 * Uses table-based layout for Gmail / Outlook / Apple Mail compatibility.
 */

const BRAND = {
  black: '#0a0a0a',
  charcoal: '#141414',
  orange: '#E85D04',
  orangeSoft: '#F48C06',
  cream: '#F5F0E8',
  muted: '#A8A29A',
  line: '#2A2A2A',
};

/**
 * @param {Object} data
 * @param {string} data.memberName
 * @param {string} [data.membershipNumber]
 * @param {string} [data.membershipRole] - Ranger | Pre-Ranger | Member (only if confirmed)
 * @param {string} [data.appAccessUrl]
 * @param {string} [data.logoUrl] - Absolute HTTPS URL to official logo (light/white on dark)
 */
function buildWelcomeApprovalEmail(data) {
  const memberName = safeText(data.memberName) || 'Adventurer';
  const membershipNumber = data.membershipNumber ? safeText(data.membershipNumber) : null;
  const membershipRole = data.membershipRole ? safeText(data.membershipRole) : null;
  const appAccessUrl = data.appAccessUrl ? String(data.appAccessUrl).trim() : null;
  const logoUrl = data.logoUrl ? String(data.logoUrl).trim() : null;

  const subject = 'Welcome to Keepers Adventures';
  const html = renderHtml({
    memberName,
    membershipNumber,
    membershipRole,
    appAccessUrl,
    logoUrl,
  });
  const text = renderText({
    memberName,
    membershipNumber,
    membershipRole,
    appAccessUrl,
  });

  return { subject, html, text };
}

function renderHtml({ memberName, membershipNumber, membershipRole, appAccessUrl, logoUrl }) {
  const detailsRows = [];
  if (membershipNumber) {
    detailsRows.push(detailRow('Membership number', membershipNumber));
  }
  if (membershipRole) {
    detailsRows.push(detailRow('Membership role', membershipRole));
  }
  const detailsBlock =
    detailsRows.length > 0
      ? `
      <tr>
        <td style="padding:28px 40px 8px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${BRAND.line};">
            ${detailsRows.join('\n')}
          </table>
        </td>
      </tr>`
      : '';

  const ctaBlock = appAccessUrl
    ? `
      <tr>
        <td align="center" style="padding:32px 40px 8px;">
          <a href="${escapeAttr(appAccessUrl)}"
             style="display:inline-block;background:${BRAND.orange};color:#0a0a0a;font-family:Georgia,'Times New Roman',serif;font-size:13px;letter-spacing:0.18em;text-transform:uppercase;text-decoration:none;padding:16px 36px;font-weight:700;">
            Explore Keepers Adventures
          </a>
        </td>
      </tr>`
    : '';

  const logoBlock = logoUrl
    ? `
      <tr>
        <td align="center" style="padding:40px 40px 12px;">
          <img src="${escapeAttr(logoUrl)}"
               alt="Keepers Adventures"
               width="220"
               style="display:block;width:220px;max-width:70%;height:auto;border:0;outline:none;text-decoration:none;" />
        </td>
      </tr>`
    : `
      <tr>
        <td align="center" style="padding:40px 40px 12px;font-family:Georgia,'Times New Roman',serif;font-size:22px;letter-spacing:0.28em;color:${BRAND.cream};text-transform:uppercase;">
          Keepers Adventures
        </td>
      </tr>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta http-equiv="X-UA-Compatible" content="IE=edge" />
  <title>${escapeHtml(subjectSafe())}</title>
  <!--[if mso]>
  <noscript>
    <xml>
      <o:OfficeDocumentSettings>
        <o:PixelsPerInch>96</o:PixelsPerInch>
      </o:OfficeDocumentSettings>
    </xml>
  </noscript>
  <![endif]-->
</head>
<body style="margin:0;padding:0;background:${BRAND.black};color:${BRAND.cream};">
  <div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">
    Your membership has been approved. Welcome to Keepers Adventures.
  </div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${BRAND.black};padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:${BRAND.charcoal};border:1px solid ${BRAND.line};">
          ${logoBlock}
          <tr>
            <td align="center" style="padding:8px 40px 0;">
              <div style="width:48px;height:2px;background:${BRAND.orange};margin:0 auto;"></div>
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:28px 40px 8px;font-family:Georgia,'Times New Roman',serif;font-size:11px;letter-spacing:0.32em;text-transform:uppercase;color:${BRAND.orangeSoft};">
              Welcome to Keepers Adventures
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:4px 40px 24px;font-family:Georgia,'Times New Roman',serif;font-size:28px;line-height:1.25;color:${BRAND.cream};font-weight:400;">
              Your journey starts here.
            </td>
          </tr>
          <tr>
            <td style="padding:8px 40px 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:16px;line-height:1.7;color:${BRAND.cream};">
              <p style="margin:0 0 18px;">Hey ${escapeHtml(memberName)},</p>
              <p style="margin:0 0 18px;">Welcome to Keepers Adventures!</p>
              <p style="margin:0 0 18px;">
                Your membership has officially been approved, and we&rsquo;re excited to have you as part of a community built around exploration, adventure, and the spirit of the off-road lifestyle.
              </p>
              <p style="margin:0 0 18px;">
                This is more than just an application. It&rsquo;s your entry into a community of people who share the same passion for discovering new places, pushing boundaries and making every adventure count.
              </p>
              <p style="margin:0 0 18px;">
                Get ready to explore, connect with fellow members, join upcoming adventures and create experiences worth remembering.
              </p>
              <p style="margin:0;font-family:Georgia,'Times New Roman',serif;font-size:18px;color:${BRAND.cream};">
                Your membership is now active.
              </p>
            </td>
          </tr>
          ${detailsBlock}
          ${ctaBlock}
          <tr>
            <td align="center" style="padding:36px 40px 12px;font-family:Georgia,'Times New Roman',serif;font-size:14px;font-style:italic;color:${BRAND.muted};">
              Not just off-road. A way of life.
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:8px 40px 40px;font-family:Georgia,'Times New Roman',serif;font-size:12px;letter-spacing:0.28em;text-transform:uppercase;color:${BRAND.cream};">
              Keepers Adventures
            </td>
          </tr>
        </table>
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;">
          <tr>
            <td align="center" style="padding:20px 24px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:11px;line-height:1.5;color:${BRAND.muted};">
              You received this email because an Admin approved your Keepers Adventures membership.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function detailRow(label, value) {
  return `<tr>
    <td style="padding:14px 18px;border-bottom:1px solid ${BRAND.line};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:11px;letter-spacing:0.16em;text-transform:uppercase;color:${BRAND.muted};width:42%;">
      ${escapeHtml(label)}
    </td>
    <td style="padding:14px 18px;border-bottom:1px solid ${BRAND.line};font-family:Georgia,'Times New Roman',serif;font-size:15px;color:${BRAND.cream};">
      ${escapeHtml(value)}
    </td>
  </tr>`;
}

function renderText({ memberName, membershipNumber, membershipRole, appAccessUrl }) {
  const lines = [
    'WELCOME TO KEEPERS ADVENTURES',
    '',
    'Your journey starts here.',
    '',
    `Hey ${memberName},`,
    '',
    'Welcome to Keepers Adventures!',
    '',
    "Your membership has officially been approved, and we're excited to have you as part of a community built around exploration, adventure, and the spirit of the off-road lifestyle.",
    '',
    "This is more than just an application. It's your entry into a community of people who share the same passion for discovering new places, pushing boundaries and making every adventure count.",
    '',
    'Get ready to explore, connect with fellow members, join upcoming adventures and create experiences worth remembering.',
    '',
    'Your membership is now active.',
  ];

  if (membershipNumber) {
    lines.push('', `Membership number: ${membershipNumber}`);
  }
  if (membershipRole) {
    lines.push(`Membership role: ${membershipRole}`);
  }
  if (appAccessUrl) {
    lines.push('', 'Explore Keepers Adventures:', appAccessUrl);
  }

  lines.push('', 'Not just off-road. A way of life.', '', 'KEEPERS ADVENTURES');
  return lines.join('\n');
}

function subjectSafe() {
  return 'Welcome to Keepers Adventures';
}

function safeText(value) {
  if (value == null) return '';
  return String(value).replace(/\s+/g, ' ').trim();
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttr(value) {
  return escapeHtml(value).replace(/`/g, '');
}

module.exports = {
  buildWelcomeApprovalEmail,
  BRAND,
};
