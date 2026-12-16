/**
 * Thin dispatch helper for all app-owned transactional emails.
 * Uses EMAIL_PROVIDER (smtp | resend | console | none). Never logs secrets.
 */
const { getEmailProvider } = require('../email/providers');
const { env } = require('../config/env');

function sanitizeMailError(err) {
  return String(err?.message || err || 'send failed')
    .replace(/pass(word)?[=:].*/gi, '[redacted]')
    .replace(/re_[A-Za-z0-9_]+/g, '[redacted]')
    .slice(0, 300);
}

/**
 * @param {{
 *   to: string,
 *   subject: string,
 *   html: string,
 *   text: string,
 *   tags?: Record<string, string>,
 * }} payload
 */
async function sendOutboundEmail(payload) {
  const to = String(payload?.to || '').trim();
  if (!to) {
    return { ok: false, skipped: true, reason: 'missing_recipient' };
  }

  const provider = getEmailProvider();
  if (!provider || provider.name === 'none') {
    return {
      ok: false,
      skipped: true,
      reason: 'provider_none',
      provider: 'none',
    };
  }

  try {
    const result = await provider.send({
      to,
      subject: payload.subject,
      html: payload.html,
      text: payload.text,
      replyTo: env.emailReplyTo || undefined,
      tags: payload.tags,
    });
    if (!result.accepted) {
      return {
        ok: false,
        skipped: false,
        provider: result.provider,
        error: result.error || 'provider_rejected',
      };
    }
    return {
      ok: true,
      provider: result.provider,
      messageId: result.messageId || null,
    };
  } catch (err) {
    return {
      ok: false,
      skipped: false,
      error: sanitizeMailError(err),
    };
  }
}

module.exports = {
  sendOutboundEmail,
  sanitizeMailError,
};
