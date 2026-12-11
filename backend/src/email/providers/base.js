/**
 * @typedef {Object} OutboundEmail
 * @property {string} to
 * @property {string} subject
 * @property {string} html
 * @property {string} text
 * @property {string} [replyTo]
 * @property {Object} [tags]
 */

/**
 * @typedef {Object} ProviderSendResult
 * @property {boolean} accepted - Provider API accepted the message (not inbox delivery proof)
 * @property {string|null} messageId
 * @property {string} provider
 * @property {string|null} error
 */

/**
 * @param {Partial<ProviderSendResult>} partial
 * @returns {ProviderSendResult}
 */
function result(partial) {
  return {
    accepted: Boolean(partial.accepted),
    messageId: partial.messageId || null,
    provider: partial.provider || 'unknown',
    error: partial.error || null,
  };
}

module.exports = { result };
