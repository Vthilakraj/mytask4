const { v4: uuidv4 } = require('uuid');
const { pool, ensureSchema } = require('../db/db');

const VALID_TRANSITIONS = {
  created: ['pending', 'cancelled'],
  pending: ['paid', 'failed', 'cancelled'],
  paid: ['refunded'],
  failed: [],
  cancelled: [],
  refunded: [],
};

function rowToOrder(row) {
  if (!row) return null;
  return {
    id: row.id,
    idempotencyKey: row.idempotency_key,
    ticketId: row.ticket_id,
    quantity: row.quantity,
    amount: row.amount,
    currency: row.currency,
    provider: row.provider,
    providerOrderId: row.provider_order_id,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function createOrder({ idempotencyKey, ticketId, quantity, amount, currency, provider }) {
  await ensureSchema();
  const id = uuidv4();
  const { rows } = await pool.query(
    `INSERT INTO orders (id, idempotency_key, ticket_id, quantity, amount, currency, provider, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'created')
     RETURNING *`,
    [id, idempotencyKey || null, ticketId, quantity, amount, currency, provider]
  );
  await pool.query(
    `INSERT INTO order_history (order_id, status, reason) VALUES ($1, 'created', 'order_created')`,
    [id]
  );
  return rowToOrder(rows[0]);
}

async function getOrder(id) {
  await ensureSchema();
  const { rows } = await pool.query(`SELECT * FROM orders WHERE id = $1`, [id]);
  return rowToOrder(rows[0]);
}

async function getOrderByProviderOrderId(provider, providerOrderId) {
  await ensureSchema();
  const { rows } = await pool.query(
    `SELECT * FROM orders WHERE provider = $1 AND provider_order_id = $2`,
    [provider, providerOrderId]
  );
  return rowToOrder(rows[0]);
}

async function setProviderOrderId(id, providerOrderId) {
  await ensureSchema();
  const { rows } = await pool.query(
    `UPDATE orders SET provider_order_id = $2, updated_at = now() WHERE id = $1 RETURNING *`,
    [id, providerOrderId]
  );
  return rowToOrder(rows[0]);
}

/**
 * Transition an order's status, enforcing the state machine and guarding
 * against duplicate/out-of-order webhook deliveries.
 * Returns { order, applied } where applied=false means the transition was
 * a no-op (already in target state or an invalid/late transition).
 */
async function transitionOrder(id, targetStatus, meta = {}) {
  await ensureSchema();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(`SELECT * FROM orders WHERE id = $1 FOR UPDATE`, [id]);
    const order = rowToOrder(rows[0]);
    if (!order) {
      await client.query('ROLLBACK');
      return { order: null, applied: false };
    }

    if (order.status === targetStatus) {
      await client.query('ROLLBACK');
      return { order, applied: false }; // already applied - idempotent no-op
    }

    const allowed = VALID_TRANSITIONS[order.status] || [];
    if (!allowed.includes(targetStatus)) {
      await client.query('ROLLBACK');
      return { order, applied: false };
    }

    const { rows: updatedRows } = await client.query(
      `UPDATE orders SET status = $2, updated_at = now() WHERE id = $1 RETURNING *`,
      [id, targetStatus]
    );
    await client.query(
      `INSERT INTO order_history (order_id, status, reason, event_id) VALUES ($1, $2, $3, $4)`,
      [id, targetStatus, meta.reason || null, meta.eventId || null]
    );
    await client.query('COMMIT');
    return { order: rowToOrder(updatedRows[0]), applied: true };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// --- Request-level idempotency for POST /api/orders ---
async function getOrderIdForIdempotencyKey(key) {
  if (!key) return null;
  await ensureSchema();
  const { rows } = await pool.query(`SELECT id FROM orders WHERE idempotency_key = $1`, [key]);
  return rows[0] ? rows[0].id : null;
}

// --- Event-level idempotency for webhooks ---
async function hasProcessedWebhookEvent(provider, eventId) {
  await ensureSchema();
  const { rows } = await pool.query(
    `SELECT 1 FROM webhook_events WHERE provider = $1 AND event_id = $2`,
    [provider, eventId]
  );
  return rows.length > 0;
}

async function markWebhookEventProcessed(provider, eventId) {
  await ensureSchema();
  await pool.query(
    `INSERT INTO webhook_events (provider, event_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
    [provider, eventId]
  );
}

async function getStalePendingOrders(cutoffDate) {
  await ensureSchema();
  const { rows } = await pool.query(
    `SELECT * FROM orders WHERE status = 'pending' AND updated_at < $1`,
    [cutoffDate]
  );
  return rows.map(rowToOrder);
}

module.exports = {
  createOrder,
  getOrder,
  getOrderByProviderOrderId,
  setProviderOrderId,
  transitionOrder,
  getOrderIdForIdempotencyKey,
  hasProcessedWebhookEvent,
  markWebhookEventProcessed,
  getStalePendingOrders,
};
