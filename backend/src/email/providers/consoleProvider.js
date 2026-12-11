const { result } = require('./base');

/**
 * Dev / test provider that never contacts an external API.
 * Records acceptance in-memory for assertions; does not prove inbox delivery.
 */
function createConsoleProvider({ store = null } = {}) {
  const sent = store || [];

  return {
    name: 'console',
    sent,

    /**
     * @param {import('./base').OutboundEmail} email
     * @returns {Promise<import('./base').ProviderSendResult>}
     */
    async send(email) {
      const entry = {
        to: email.to,
        subject: email.subject,
        html: email.html,
        text: email.text,
        at: new Date().toISOString(),
      };
      sent.push(entry);
      // eslint-disable-next-line no-console
      console.info(
        `[email:console] accepted to=${email.to} subject=${JSON.stringify(email.subject)}`,
      );
      return result({
        accepted: true,
        messageId: `console-${sent.length}`,
        provider: 'console',
      });
    },
  };
}

module.exports = { createConsoleProvider };
