const nodemailer = require('nodemailer');
const { result } = require('./base');

/**
 * Gmail / Google Workspace SMTP provider (nodemailer).
 * Never log SMTP passwords or raw auth material.
 *
 * @param {{
 *   host: string,
 *   port?: number,
 *   user: string,
 *   pass: string,
 *   from: string,
 *   replyTo?: string|null,
 * }} config
 */
function createSmtpProvider(config) {
  const host = String(config.host || '').trim();
  const port = Number(config.port) || 587;
  const user = String(config.user || '').trim();
  const pass = String(config.pass || '');
  const from = String(config.from || '').trim();
  const replyTo = config.replyTo ? String(config.replyTo).trim() : '';

  let transporter = null;

  function getTransporter() {
    if (transporter) return transporter;
    transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      auth: { user, pass },
      // Prevent Render/API workers from hanging forever on blocked SMTP ports.
      connectionTimeout: 12_000,
      greetingTimeout: 12_000,
      socketTimeout: 20_000,
    });
    return transporter;
  }

  return {
    name: 'smtp',

    /**
     * @param {import('./base').OutboundEmail} email
     * @returns {Promise<import('./base').ProviderSendResult>}
     */
    async send(email) {
      if (!host || !user || !pass) {
        return result({
          accepted: false,
          provider: 'smtp',
          error: 'SMTP_HOST / SMTP_USER / SMTP_PASS are not configured',
        });
      }
      if (!from) {
        return result({
          accepted: false,
          provider: 'smtp',
          error: 'EMAIL_FROM is not configured',
        });
      }
      if (!email?.to) {
        return result({
          accepted: false,
          provider: 'smtp',
          error: 'Missing recipient email',
        });
      }

      try {
        const info = await getTransporter().sendMail({
          from,
          to: email.to,
          subject: email.subject,
          html: email.html,
          text: email.text,
          ...(replyTo || email.replyTo
            ? { replyTo: replyTo || email.replyTo }
            : {}),
        });
        return result({
          accepted: true,
          messageId: info.messageId ? String(info.messageId) : null,
          provider: 'smtp',
        });
      } catch (err) {
        return result({
          accepted: false,
          provider: 'smtp',
          error: sanitizeSmtpError(err),
        });
      }
    },

    /** Connection/auth check without sending mail. */
    async verify() {
      if (!host || !user || !pass) {
        return {
          ok: false,
          error: 'SMTP_HOST / SMTP_USER / SMTP_PASS are not configured',
        };
      }
      try {
        await getTransporter().verify();
        return { ok: true };
      } catch (err) {
        return { ok: false, error: sanitizeSmtpError(err) };
      }
    },
  };
}

function sanitizeSmtpError(err) {
  const message = String(err?.response || err?.message || 'SMTP error')
    .replace(/pass(word)?[=:].*/gi, '[redacted]')
    .replace(/auth[^;\n]*/gi, 'auth[redacted]')
    .slice(0, 500);
  return message;
}

module.exports = { createSmtpProvider, sanitizeSmtpError };
