/**
 * Thin dispatch helper for all app-owned transactional emails.
 * Uses EMAIL_PROVIDER (smtp | resend | console | none). Never logs secrets.
 *
 * Auth/signup/reset must NOT block on SMTP — use queueOutboundEmail.
 */
const { getEmailProvider } = require('../email/providers');
const { env } = require('../config/env');

const SEND_TIMEOUT_MS = 15_000;

function sanitizeMailError(err) {
  return String(err?.message || err || 'send failed')
    .replace(/pass(word)?[=:].*/gi, '[redacted]')
    .replace(/re_[A-Za-z0-9_]+/g, '[redacted]')
    .slice(0, 300);
}

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${label} timed out after ${ms}ms`)),
      ms,
    );
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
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
    const result = await withTimeout(
      provider.send({
        to,
        subject: payload.subject,
        html: payload.html,
        text: payload.text,
        replyTo: env.emailReplyTo || undefined,
        tags: payload.tags,
      }),
      SEND_TIMEOUT_MS,
      'outbound email',
    );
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

/**
 * Fire-and-forget send so HTTP handlers can return immediately.
 * Never throws to the caller.
 */
function queueOutboundEmail(payload) {
  const tag = payload?.tags?.type || 'transactional';
  setImmediate(() => {
    sendOutboundEmail(payload)
      .then((sent) => {
        if (!sent.ok && !sent.skipped) {
          console.warn(
            `[email] queued ${tag} failed:`,
            sent.error || sent.provider || 'unknown',
          );
        }
      })
      .catch((err) => {
        console.warn(
          `[email] queued ${tag} error:`,
          sanitizeMailError(err),
        );
      });
  });
}

module.exports = {
  sendOutboundEmail,
  queueOutboundEmail,
  sanitizeMailError,
  SEND_TIMEOUT_MS,
};
