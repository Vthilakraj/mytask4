const express = require('express');
const orderStore = require('../models/orderStore');
const stripeService = require('../services/stripeService');
const razorpayService = require('../services/razorpayService');

const router = express.Router();

const SUPPORTED_PROVIDERS = ['stripe', 'razorpay'];

/**
 * POST /api/orders
 * Creates a ticket order and a corresponding payment-provider order/intent.
 *
 * Idempotency: clients MUST send an `Idempotency-Key` header. If the same
 * key is reused (e.g. the client retries after a timeout) the original
 * order is returned instead of creating a duplicate booking/charge.
 */
router.post('/', async (req, res) => {
  try {
    const idempotencyKey = req.header('Idempotency-Key');
    if (!idempotencyKey) {
      return res.status(400).json({ error: 'Idempotency-Key header is required' });
    }

    const existingOrderId = orderStore.getOrderIdForIdempotencyKey(idempotencyKey);
    if (existingOrderId) {
      const existing = orderStore.getOrder(existingOrderId);
      return res.status(200).json(toResponse(existing));
    }

    const { ticketId, quantity, amount, currency, provider } = req.body || {};

    if (!ticketId || !Number.isInteger(quantity) || quantity < 1) {
      return res.status(400).json({ error: 'ticketId and a positive integer quantity are required' });
    }
    if (!Number.isInteger(amount) || amount <= 0) {
      return res.status(400).json({ error: 'amount must be a positive integer (smallest currency unit)' });
    }
    if (!currency || typeof currency !== 'string') {
      return res.status(400).json({ error: 'currency is required' });
    }
    if (!SUPPORTED_PROVIDERS.includes(provider)) {
      return res.status(400).json({ error: `provider must be one of ${SUPPORTED_PROVIDERS.join(', ')}` });
    }

    const order = orderStore.createOrder({ idempotencyKey, ticketId, quantity, amount, currency, provider });

    let providerData;
    if (provider === 'stripe') {
      const intent = await stripeService.createPaymentIntent(order);
      orderStore.setProviderOrderId(order.id, intent.id);
      providerData = { clientSecret: intent.client_secret, providerOrderId: intent.id };
    } else {
      const rpOrder = await razorpayService.createOrder(order);
      orderStore.setProviderOrderId(order.id, rpOrder.id);
      providerData = { providerOrderId: rpOrder.id, keyId: process.env.RAZORPAY_KEY_ID };
    }

    orderStore.transitionOrder(order.id, 'pending', { reason: 'provider_order_created' });
    orderStore.saveIdempotencyKey(idempotencyKey, order.id);

    const finalOrder = orderStore.getOrder(order.id);
    return res.status(201).json({ ...toResponse(finalOrder), ...providerData });
  } catch (err) {
    console.error('Error creating order:', err);
    return res.status(500).json({ error: 'Failed to create order' });
  }
});

/**
 * GET /api/orders/:id
 * Allows the frontend to poll for the authoritative order status. This is
 * informational only - the status itself is only ever changed by verified
 * webhook events (or explicit cancellation), never by this endpoint.
 */
router.get('/:id', (req, res) => {
  const order = orderStore.getOrder(req.params.id);
  if (!order) return res.status(404).json({ error: 'Order not found' });
  return res.json(toResponse(order));
});

/**
 * POST /api/orders/:id/cancel
 * Allows a user to cancel an order they abandoned before paying (e.g.
 * closed the checkout modal). Only orders that have not been paid yet can
 * be cancelled.
 */
router.post('/:id/cancel', (req, res) => {
  const { order, applied } = orderStore.transitionOrder(req.params.id, 'cancelled', { reason: 'user_cancelled' });
  if (!order) return res.status(404).json({ error: 'Order not found' });
  if (!applied && order.status !== 'cancelled') {
    return res.status(409).json({ error: `Cannot cancel order in status '${order.status}'` });
  }
  return res.json(toResponse(orderStore.getOrder(req.params.id)));
});

function toResponse(order) {
  return {
    id: order.id,
    ticketId: order.ticketId,
    quantity: order.quantity,
    amount: order.amount,
    currency: order.currency,
    provider: order.provider,
    status: order.status,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}

module.exports = router;
