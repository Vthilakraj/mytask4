# Ticket Payment Gateway

Express backend for ticket purchases with Stripe/Razorpay, idempotent order
creation, and signature-verified webhooks. See `PAYMENT_LIFECYCLE.md` for the
full lifecycle, idempotency, and security design.

## Local Development

```bash
cp .env.example .env   # fill in DATABASE_URL and provider keys
npm install
npm start               # http://localhost:3000
```

Requires a Postgres database (the schema is created automatically on first
request).

## Deploying to Vercel

This project is set up to run as a Vercel serverless function:

- `api/index.js` exports the Express app; `vercel.json` rewrites all
  requests to it.
- `vercel.json` also configures a Cron job that calls `GET /api/sweep` every
  5 minutes to fail orders stuck in `pending` past `PAYMENT_TIMEOUT_MS`.

### Steps

1. Push this repo to GitHub and import it into Vercel.
2. Provision a Postgres database (e.g. **Vercel Postgres**, Supabase, or
   Neon) and set `DATABASE_URL` in the Vercel project's Environment
   Variables.
3. Set the remaining environment variables from `.env.example`:
   - `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`
   - `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`
   - `CRON_SECRET` (any random string - Vercel Cron sends it automatically
     as a Bearer token)
4. Deploy. Configure your Stripe/Razorpay webhook endpoints to point at:
   - `https://<your-app>.vercel.app/webhooks/stripe`
   - `https://<your-app>.vercel.app/webhooks/razorpay`
5. Verify `GET https://<your-app>.vercel.app/health` returns `{"status":"ok"}`.

### Notes

- Webhook routes use `req.rawBody` for signature verification — this is
  preserved by the `express.json({ verify })` hook in `src/app.js` and works
  the same way under Vercel's Node runtime.
- The Postgres connection uses `ssl: { rejectUnauthorized: false }` for
  non-local connections, which is required by most managed Postgres
  providers (Supabase/Neon/Vercel Postgres).
