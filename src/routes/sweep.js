const express = require('express');
const orderStore = require('../models/orderStore');

const router = express.Router();

const PAYMENT_TIMEOUT_MS = Number(process.env.PAYMENT_TIMEOUT_MS || 15 * 60 * 1000);

/**
 * POST /api/sweep
 * Marks orders stuck in 'pending' for longer than PAYMENT_TIMEOUT_MS as
 * 'failed' (payment timeout), releasing held ticket inventory.
 *
 * Intended to be invoked periodically by Vercel Cron (see vercel.json).
 * Protected by CRON_SECRET so it cannot be triggered by the public.
 */
async function sweep(req, res) {
  const expected = process.env.CRON_SECRET;
  if (expected) {
    const auth = req.header('authorization');
    if (auth !== `Bearer ${expected}`) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
  }

  const cutoff = new Date(Date.now() - PAYMENT_TIMEOUT_MS);
  const stale = await orderStore.getStalePendingOrders(cutoff);

  for (const order of stale) {
    await orderStore.transitionOrder(order.id, 'failed', { reason: 'payment_timeout' });
  }

  return res.json({ swept: stale.length });
}

router.get('/', sweep);
router.post('/', sweep);

module.exports = router;
