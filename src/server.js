require('dotenv').config();
const express = require('express');
const { rawBodySaver } = require('./middleware/rawBody');
const ordersRouter = require('./routes/orders');
const webhooksRouter = require('./routes/webhooks');
const orderStore = require('./models/orderStore');
const db = require('./db/db');

const app = express();

// Webhook routes need the raw body for signature verification, so they are
// mounted with their own JSON parser (verify hook) BEFORE the general
// json() parser used by the rest of the API.
app.use('/webhooks', express.json({ verify: rawBodySaver }), webhooksRouter);

app.use(express.json());

app.use('/api/orders', ordersRouter);

app.get('/health', (req, res) => res.json({ status: 'ok' }));

// Sweep stale 'pending' orders that never received a terminal webhook
// (payment timeout / abandoned checkout) and mark them as failed so seats
// are released and the booking is not left in limbo.
const PAYMENT_TIMEOUT_MS = Number(process.env.PAYMENT_TIMEOUT_MS || 15 * 60 * 1000);

function sweepTimedOutOrders() {
  const cutoff = Date.now() - PAYMENT_TIMEOUT_MS;
  const stale = db
    .get('orders')
    .filter((o) => o.status === 'pending' && new Date(o.updatedAt).getTime() < cutoff)
    .value();

  for (const order of stale) {
    orderStore.transitionOrder(order.id, 'failed', { reason: 'payment_timeout' });
  }
}

const sweepInterval = setInterval(sweepTimedOutOrders, 60 * 1000);
sweepInterval.unref();

const PORT = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(PORT, () => console.log(`Payment server listening on port ${PORT}`));
}

module.exports = app;
