const { result } = require('./base');

const RESEND_API_URL = 'https://api.resend.com/emails';

/**
 * Resend transactional email provider (HTTPS API).
 * Credentials must stay in backend env — never ship to mobile/admin clients.
 *
 * @param {{ apiKey: string, from: string }} config
 */
function createResendProvider(config) {
  const apiKey = (config.apiKey || '').trim();
  const from = (config.from || '').trim();

  return {
    name: 'resend',

    /**
     * @param {import('./base').OutboundEmail} email
     * @returns {Promise<import('./base').ProviderSendResult>}
     */
    async send(email) {
      if (!apiKey) {
        return result({
          accepted: false,
          provider: 'resend',
          error: 'RESEND_API_KEY is not configured',
        });
      }
      if (!from) {
        return result({
          accepted: false,
          provider: 'resend',
          error: 'EMAIL_FROM is not configured',
        });
      }
      if (!email?.to) {
        return result({
          accepted: false,
          provider: 'resend',
          error: 'Missing recipient email',
        });
      }

      let response;
      try {
        response = await fetch(RESEND_API_URL, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from,
            to: [email.to],
            subject: email.subject,
            html: email.html,
            text: email.text,
            ...(email.replyTo ? { reply_to: email.replyTo } : {}),
            ...(email.tags ? { tags: Object.entries(email.tags).map(([name, value]) => ({ name, value: String(value) })) } : {}),
          }),
        });
      } catch (err) {
        return result({
          accepted: false,
          provider: 'resend',
          error: sanitizeError(err),
        });
      }

      let body = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }

      if (!response.ok) {
        const message =
          (body && (body.message || body.error || body.name)) ||
          `Resend HTTP ${response.status}`;
        return result({
          accepted: false,
          provider: 'resend',
          error: String(message).slice(0, 500),
        });
      }

      return result({
        accepted: true,
        messageId: body?.id ? String(body.id) : null,
        provider: 'resend',
      });
    },
  };
}

function sanitizeError(err) {
  const message = err && err.message ? String(err.message) : 'Network error contacting Resend';
  return message.replace(/re_[A-Za-z0-9_]+/g, '[redacted]').slice(0, 500);
}

module.exports = { createResendProvider };
