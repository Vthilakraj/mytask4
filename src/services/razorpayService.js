const crypto = require('crypto');
const Razorpay = require('razorpay');

const razorpay = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID || 'rzp_test_placeholder',
  key_secret: process.env.RAZORPAY_KEY_SECRET || 'placeholder',
});

/**
 * Create a Razorpay order. `receipt` is set to our internal order id so the
 * order can be looked up if a webhook arrives before the create-order
 * response is processed.
 */
async function createOrder(order) {
  return razorpay.orders.create({
    amount: order.amount, // amount in paise
    currency: order.currency.toUpperCase(),
    receipt: order.id,
    notes: { orderId: order.id, ticketId: String(order.ticketId) },
  });
}

/**
 * Verify the signature returned by Razorpay Checkout after a payment
 * completes on the client. This is a SECONDARY check only - the
 * authoritative confirmation must come from the verified webhook.
 */
function verifyPaymentSignature({ razorpay_order_id, razorpay_payment_id, razorpay_signature }) {
  const expected = crypto
    .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
    .update(`${razorpay_order_id}|${razorpay_payment_id}`)
    .digest('hex');
  return timingSafeEqual(expected, razorpay_signature);
}

/**
 * Verify the X-Razorpay-Signature header on incoming webhooks using the
 * raw request body and the dedicated webhook secret.
 */
function verifyWebhookSignature(rawBody, signatureHeader) {
  const expected = crypto
    .createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET)
    .update(rawBody)
    .digest('hex');
  return timingSafeEqual(expected, signatureHeader);
}

function timingSafeEqual(a, b) {
  const bufA = Buffer.from(a || '', 'utf8');
  const bufB = Buffer.from(b || '', 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

module.exports = { razorpay, createOrder, verifyPaymentSignature, verifyWebhookSignature };
