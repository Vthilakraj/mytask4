const path = require('path');
const low = require('lowdb');
const FileSync = require('lowdb/adapters/FileSync');

const adapter = new FileSync(path.join(__dirname, 'data.json'));
const db = low(adapter);

// orders: { id, idempotencyKey, ticketId, quantity, amount, currency, provider,
//           providerOrderId, status, createdAt, updatedAt, history: [] }
// idempotency: { key -> orderId }  (request-level idempotency for /api/orders)
// webhookEvents: { id -> { provider, eventId, receivedAt } } (event-level idempotency)
db.defaults({ orders: [], idempotencyKeys: {}, webhookEvents: {} }).write();

module.exports = db;
