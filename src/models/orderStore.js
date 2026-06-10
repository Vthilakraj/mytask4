const { v4: uuidv4 } = require('uuid');
const db = require('../db/db');

const VALID_TRANSITIONS = {
  created: ['pending', 'cancelled'],
  pending: ['paid', 'failed', 'cancelled'],
  paid: ['refunded'],
  failed: [],
  cancelled: [],
  refunded: [],
};

function createOrder({ idempotencyKey, ticketId, quantity, amount, currency, provider }) {
  const now = new Date().toISOString();
  const order = {
    id: uuidv4(),
    idempotencyKey: idempotencyKey || null,
    ticketId,
    quantity,
    amount,
    currency,
    provider,
    providerOrderId: null,
    status: 'created',
    createdAt: now,
    updatedAt: now,
    history: [{ status: 'created', at: now }],
  };
  db.get('orders').push(order).write();
  return order;
}

function getOrder(id) {
  return db.get('orders').find({ id }).value();
}

function getOrderByProviderOrderId(provider, providerOrderId) {
  return db.get('orders').find({ provider, providerOrderId }).value();
}

function setProviderOrderId(id, providerOrderId) {
  db.get('orders').find({ id }).assign({ providerOrderId, updatedAt: new Date().toISOString() }).write();
  return getOrder(id);
}

/**
 * Transition an order's status, enforcing the state machine and guarding
 * against duplicate/out-of-order webhook deliveries.
 * Returns { order, applied } where applied=false means the transition was
 * a no-op (already in target state or an invalid/late transition).
 */
function transitionOrder(id, targetStatus, meta = {}) {
  const order = getOrder(id);
  if (!order) return { order: null, applied: false };

  if (order.status === targetStatus) {
    return { order, applied: false }; // already applied - idempotent no-op
  }

  const allowed = VALID_TRANSITIONS[order.status] || [];
  if (!allowed.includes(targetStatus)) {
    return { order, applied: false };
  }

  const now = new Date().toISOString();
  const updated = {
    status: targetStatus,
    updatedAt: now,
  };
  db.get('orders')
    .find({ id })
    .assign(updated)
    .get('history')
    .push({ status: targetStatus, at: now, ...meta })
    .write();

  return { order: getOrder(id), applied: true };
}

// --- Request-level idempotency for POST /api/orders ---
function getOrderIdForIdempotencyKey(key) {
  if (!key) return null;
  return db.get('idempotencyKeys').get(key).value();
}

function saveIdempotencyKey(key, orderId) {
  if (!key) return;
  db.get('idempotencyKeys').set(key, orderId).write();
}

// --- Event-level idempotency for webhooks ---
function hasProcessedWebhookEvent(provider, eventId) {
  return Boolean(db.get('webhookEvents').get(`${provider}:${eventId}`).value());
}

function markWebhookEventProcessed(provider, eventId) {
  db.get('webhookEvents')
    .set(`${provider}:${eventId}`, { provider, eventId, receivedAt: new Date().toISOString() })
    .write();
}

module.exports = {
  createOrder,
  getOrder,
  getOrderByProviderOrderId,
  setProviderOrderId,
  transitionOrder,
  getOrderIdForIdempotencyKey,
  saveIdempotencyKey,
  hasProcessedWebhookEvent,
  markWebhookEventProcessed,
};
