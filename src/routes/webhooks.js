const express = require('express');
const orderStore = require('../models/orderStore');
const stripeService = require('../services/stripeService');
const razorpayService = require('../services/razorpayService');

const router = express.Router();

/**
 * POST /webhooks/stripe
 * Stripe is the SOURCE OF TRUTH for payment status. The frontend success
 * callback is never trusted on its own - this handler verifies the
 * signature and applies the resulting state transition.
 */
router.post('/stripe', async (req, res) => {
  const signature = req.header('stripe-signature');
  let event;
  try {
    event = stripeService.verifyWebhookSignature(req.rawBody, signature);
  } catch (err) {
    console.error('Stripe webhook signature verification failed:', err.message);
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  // Replay/duplicate-delivery protection: Stripe may send the same event
  // more than once. We record processed event IDs and no-op on repeats.
  if (await orderStore.hasProcessedWebhookEvent('stripe', event.id)) {
    return res.status(200).json({ received: true, duplicate: true });
  }

  const obj = event.data.object;
  const orderId = obj.metadata && obj.metadata.orderId;

  if (!orderId) {
    // Not one of our payment intents - acknowledge so Stripe stops retrying.
    await orderStore.markWebhookEventProcessed('stripe', event.id);
    return res.status(200).json({ received: true });
  }

  switch (event.type) {
    case 'payment_intent.succeeded':
      await orderStore.transitionOrder(orderId, 'paid', { reason: 'stripe:payment_intent.succeeded', eventId: event.id });
      break;
    case 'payment_intent.payment_failed':
      await orderStore.transitionOrder(orderId, 'failed', { reason: 'stripe:payment_intent.payment_failed', eventId: event.id });
      break;
    case 'payment_intent.canceled':
      await orderStore.transitionOrder(orderId, 'cancelled', { reason: 'stripe:payment_intent.canceled', eventId: event.id });
      break;
    case 'charge.refunded':
      await orderStore.transitionOrder(orderId, 'refunded', { reason: 'stripe:charge.refunded', eventId: event.id });
      break;
    default:
      // Unhandled event types are acknowledged but ignored.
      break;
  }

  await orderStore.markWebhookEventProcessed('stripe', event.id);
  return res.status(200).json({ received: true });
});

/**
 * POST /webhooks/razorpay
 * Razorpay webhooks are HMAC-signed with a secret that is separate from the
 * API key. We verify against the raw body before trusting the payload.
 */
router.post('/razorpay', async (req, res) => {
  const signature = req.header('x-razorpay-signature');

  if (!razorpayService.verifyWebhookSignature(req.rawBody, signature)) {
    console.error('Razorpay webhook signature verification failed');
    return res.status(400).json({ error: 'Invalid signature' });
  }

  const event = JSON.parse(req.rawBody.toString('utf8'));
  const eventId = req.header('x-razorpay-event-id') || `${event.event}:${event.created_at}`;

  if (await orderStore.hasProcessedWebhookEvent('razorpay', eventId)) {
    return res.status(200).json({ received: true, duplicate: true });
  }

  const payload = event.payload || {};
  const entity = (payload.payment && payload.payment.entity) || (payload.order && payload.order.entity);
  const providerOrderId = entity && (entity.order_id || entity.id);

  const order = providerOrderId ? await orderStore.getOrderByProviderOrderId('razorpay', providerOrderId) : null;

  if (!order) {
    await orderStore.markWebhookEventProcessed('razorpay', eventId);
    return res.status(200).json({ received: true });
  }

  switch (event.event) {
    case 'payment.captured':
    case 'order.paid':
      await orderStore.transitionOrder(order.id, 'paid', { reason: `razorpay:${event.event}`, eventId });
      break;
    case 'payment.failed':
      await orderStore.transitionOrder(order.id, 'failed', { reason: 'razorpay:payment.failed', eventId });
      break;
    default:
      break;
  }

  await orderStore.markWebhookEventProcessed('razorpay', eventId);
  return res.status(200).json({ received: true });
});

module.exports = router;
