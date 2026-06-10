const Stripe = require('stripe');

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY || 'sk_test_placeholder', {
  apiVersion: '2024-06-20',
});

/**
 * Create a PaymentIntent for the ticket order. The Stripe idempotency key
 * ensures that if the client retries this call (e.g. due to a network
 * timeout) we never create two PaymentIntents for the same order.
 */
async function createPaymentIntent(order) {
  const intent = await stripe.paymentIntents.create(
    {
      amount: order.amount, // amount in smallest currency unit (e.g. paise/cents)
      currency: order.currency.toLowerCase(),
      metadata: { orderId: order.id, ticketId: String(order.ticketId) },
      automatic_payment_methods: { enabled: true },
    },
    { idempotencyKey: `order_${order.id}` }
  );
  return intent;
}

/**
 * Verify the Stripe webhook signature using the raw request body.
 * Throws if the signature is invalid - caller should respond 400.
 */
function verifyWebhookSignature(rawBody, signatureHeader) {
  return stripe.webhooks.constructEvent(rawBody, signatureHeader, process.env.STRIPE_WEBHOOK_SECRET);
}

module.exports = { stripe, createPaymentIntent, verifyWebhookSignature };
