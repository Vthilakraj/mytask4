const express = require('express');
const { rawBodySaver } = require('./middleware/rawBody');
const ordersRouter = require('./routes/orders');
const webhooksRouter = require('./routes/webhooks');
const sweepRouter = require('./routes/sweep');

const app = express();

// Webhook routes need the raw body for signature verification, so they are
// mounted with their own JSON parser (verify hook) BEFORE the general
// json() parser used by the rest of the API.
app.use('/webhooks', express.json({ verify: rawBodySaver }), webhooksRouter);

app.use(express.json());

app.use('/api/orders', ordersRouter);
app.use('/api/sweep', sweepRouter);

app.get('/health', (req, res) => res.json({ status: 'ok' }));

module.exports = app;
