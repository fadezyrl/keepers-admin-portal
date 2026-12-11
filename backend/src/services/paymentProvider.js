/**
 * Payment provider abstraction for P4 marketplace.
 * No live provider credentials are assumed. Do not simulate successful charges.
 */

function getProviderName() {
  return process.env.PAYMENT_PROVIDER || 'none';
}

function isPaymentConfigured() {
  const provider = getProviderName();
  if (provider === 'none' || !provider) return false;
  if (provider === 'stripe') {
    return Boolean(process.env.STRIPE_SECRET_KEY);
  }
  return false;
}

/**
 * Create a payment intent record state for an order.
 * Returns requires_configuration when no provider is ready.
 */
async function createPaymentIntent({ orderId, amountCents, currency = 'AED' }) {
  if (!isPaymentConfigured()) {
    return {
      provider: getProviderName(),
      status: 'requires_configuration',
      providerRef: null,
      amountCents,
      currency,
      message:
        'Payment provider is not configured. Set PAYMENT_PROVIDER and provider secrets. No payment was charged.',
    };
  }

  // Provider-specific integration boundary (Stripe example scaffold).
  // Without keys this path is unreachable due to isPaymentConfigured().
  throw new Error('Payment provider adapter not fully configured for live charges');
}

function verifyWebhook(_headers, _rawBody) {
  // Implement provider signature verification when credentials exist.
  return {
    ok: false,
    reason: 'Payment webhooks require configured provider credentials',
  };
}

module.exports = {
  getProviderName,
  isPaymentConfigured,
  createPaymentIntent,
  verifyWebhook,
};
