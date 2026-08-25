# Beatcash NG — Music Investment Platform

Node.js + Express + PostgreSQL rebuild of the Beatcash app: full user and admin
functionality, wallet, investment plans, weekly ROI engine, daily music
"listen" tasks, referrals, and a **sandbox** payment gateway.

**This build ships in TEST/SANDBOX MODE by default. No real money moves.**
See the "Before You Go Live" section before flipping anything to production.

**Design:** gold / black / white brand throughout (`public/css/style.css`).
A small amount of red/green is kept only for pass/fail states (approve vs.
reject, success vs. error toasts) — money figures are gold, counts are
white, destructive actions get a thin red border. Every interactive element
(buttons, nav links, tabs, table rows, inputs) has visible hover, active/
pressed, and keyboard-focus states, and user rows in the admin Users table
are click-anywhere to open the Manage panel, not just the button.

**Payment methods:** four deposit channels — Card (sandbox checkout), Bank
Transfer (manual proof-of-payment, admin-reviewed), BTC, and Stablecoin/USDT
(the latter two are also manual: admin pastes a receiving wallet address in
Settings, the user sends funds and submits the amount + an optional tx hash,
and it lands in the same Deposits review queue as bank transfer — nothing is
auto-verified on-chain). Admin → Settings → Payment Methods has an on/off
toggle for each; Admin → Settings → Crypto Wallet Addresses is where you
paste the BTC/USDT addresses users will see. Disabling a method immediately
removes its tab from the user Wallet page and blocks the corresponding API
route (403) even if a request is sent directly. Both are stored as JSONB
rows in `settings` (`payment_methods`, `crypto_wallets`). A direct Coinbase
integration (auto-generated addresses, automatic on-chain confirmation) is a
natural next step but isn't built — this is a manual-review flow for now.

**Email (SMTP):** Admin → Settings → Email lets you configure an SMTP server
(host, port, username/password, from name/address, TLS toggle) and send a
test email, stored as JSONB under `settings.smtp_settings`. The stored
password is never sent back to the browser (masked as dots; leaving the
field blank on save keeps the existing password). `src/utils/mailer.js`
wraps `nodemailer` and is used today for a best-effort welcome email on
registration — the send never blocks or fails registration if SMTP isn't
configured yet or the send errors, it just logs a warning. Run
`npm install` after pulling this to get `nodemailer`, since it was added to
`package.json` after the initial install in this environment.

---

## 1. What's included

**User-facing**
- Register / login (JWT auth), profile
- Wallet: balance, deposit (sandbox card checkout, manual bank-transfer proof
  upload, or manual BTC/stablecoin transfer to an admin-configured wallet
  address), withdrawal requests
- Investment plans (Starter / Growth / Elite, matching the original landing
  page) and ability to invest from wallet balance
- Daily music-listening tasks that gate weekly ROI eligibility
- Referral link + commission tracking
- Full transaction history

**Admin-facing**
- Dashboard: platform-wide stats (users, wallet balances, active capital,
  ROI paid, pending queues)
- User management: search, suspend/ban/activate, manual wallet adjustments
- Deposit review queue (approve/reject, view proof of payment)
- Withdrawal review queue (approve → paid, or reject with refund)
- Investment plan CRUD (name, weekly ROI %, min/max, songs/day, duration)
- Song catalog CRUD (the daily listening tasks)
- ROI engine: dry-run preview or manual trigger (also runs automatically via
  cron, daily at 01:00 server time)
- Settings (platform mode toggle) and a full audit log of admin actions
- **Act-on-behalf-of-user ("Manage" button on any user row):** admin can
  perform every user-side action manually for a given account — credit a
  deposit instantly, process a withdrawal/payout, create an investment, log
  a daily music-task listen, and view that user's transaction history — all
  from one panel. Every one of these writes an `audit_logs` entry naming the
  admin who did it.

**Engine**
- `src/jobs/roiEngine.js` — for every active investment whose 7-day payout
  cycle is due, checks whether the user completed their daily music task on
  at least 70% of the days in that cycle. If eligible, credits
  `amount × weekly_roi_pct` to their wallet; if not, the cycle rolls over with
  no payout. Investments complete after `duration_weeks` cycles.

---

## 2. Local setup

```bash
cd beatcash
cp .env.example .env        # edit values as needed
npm install
npm run migrate             # creates all tables in Postgres
npm run seed                # creates admin + demo user, plans, songs
npm run dev                 # or: npm start
```

App runs at `http://localhost:4000`. Static frontend is served from `/public`;
API is under `/api/*`.

**Requires PostgreSQL running locally** (or point `DATABASE_URL` at any
Postgres instance). Default `.env.example` assumes a `beatcash` role/database
with password `beatcash` — create it with:

```sql
CREATE ROLE beatcash LOGIN PASSWORD 'beatcash';
CREATE DATABASE beatcash OWNER beatcash;
```

**Seeded logins**
- Admin: value of `ADMIN_EMAIL` / `ADMIN_PASSWORD` in `.env` (defaults to
  `admin@beatcash.ng` / `ChangeMe123!` — change this before sharing the app!)
- Demo user: `demo@beatcash.ng` / `Demo1234!`

---

## 3. End-to-end flow to test manually

1. Register a new user at `/login.html?tab=register` (optionally with a
   referral code from another user's Referrals page).
2. Sign in, go to **Wallet → Deposit**, use the sandbox card checkout (any
   card number except `0000 0000 0000 0000`, which simulates a decline).
   Balance updates immediately. Try the **Bank Transfer**, **BTC**, and
   **Stablecoin** tabs too (the latter two need a wallet address configured
   first — see step 2a) — as admin you can disable any of the four from
   **Settings → Payment Methods** and confirm the matching tab disappears
   from this page.
2a. As admin, go to **Settings → Crypto Wallet Addresses** and paste a BTC
   and/or USDT address, then **Settings → Email** to optionally configure
   SMTP and send yourself a test email.
3. Go to **Investment Plans**, invest an amount inside a plan's range. Wallet
   balance is debited, an `investments` row is created with
   `next_payout_date = today + 7 days`.
4. Go to **Daily Music Tasks**, "play" the required number of songs — each
   completion is logged once per song per day.
5. As admin (`/admin/dashboard.html`), go to **ROI Engine → Dry Run** to
   preview, then **Run ROI Engine Now**. In real operation this fires nightly
   via cron; for testing you can also manually backdate `next_payout_date`
   in `investments` to `CURRENT_DATE` via SQL to force a cycle due today.
6. Confirm the user's wallet balance and `total_roi_earned` increased (if
   they met the 70% task-completion bar) or that the cycle deferred silently
   otherwise.
7. As the user, request a **Withdrawal** — funds are held immediately.
8. As admin, go to **Withdrawals**, Approve, then Mark Paid.
9. Check **Admin → Audit Log** to confirm every admin action was recorded.
10. Check **Admin → Users** to confirm balances, and try Suspend/Ban and a
    manual wallet adjustment.

A scripted version of most of this (register → deposit → invest → listen →
ROI dry-run → withdraw) can be written against the API with `curl` or
`supertest` — ask if you'd like that added as `npm run test:e2e`.

---

## 4. Architecture

```
src/
  app.js            Express app, middleware, route mounting
  server.js         Entry point: DB connectivity check, cron schedule, listen
  config/db.js      pg Pool + transaction helper
  middleware/       auth (JWT), upload (multer, proof-of-payment)
  controllers/      auth, plans, investments, wallet, songs, referrals, admin
  routes/           auth, user, admin, public (unauthenticated plan listing)
  jobs/roiEngine.js Weekly ROI payout engine
  utils/helpers.js  referral codes, references, money rounding, res helpers
db/schema.sql        Full Postgres schema (users, wallets, plans,
                      investments, songs, listens, transactions, deposits,
                      withdrawals, referrals, notifications, settings,
                      audit_logs)
scripts/migrate.js   Applies schema.sql
scripts/seed.js      Seeds admin/demo users, plans, songs
public/               Static frontend (vanilla HTML/CSS/JS), reusing the
                      original Beatcash design system (public/css/style.css)
  index.html          Landing page
  login.html          Sign in / register
  dashboard.html      User app (wallet, plans, tasks, referrals, etc.)
  admin/dashboard.html Admin console
```

All money fields are `NUMERIC(16,2)` in Postgres — no floating-point drift.
Every balance-changing action is wrapped in a DB transaction
(`withTransaction`) so a crash mid-request can't leave a wallet balance and
its transaction log out of sync.

---

## 5. Before you go live — checklist

This build is intentionally sandboxed. Do **not** point real payment
gateways or real user funds at this without working through the following:

- [ ] **Regulatory status.** Confirm registration with SEC Nigeria (or your
      home regulator) for any product offering fixed investment returns.
      Cross-border users add every one of their home regulators to this
      list. Get this in writing from counsel before accepting a single real
      deposit.
- [ ] **Revenue reality check.** The seeded plans (4–9% *per week*) are
      placeholders that mirror the original landing page — they are not
      grounded in any real royalty yield. Before going live, replace
      `weekly_roi_pct` on each plan with numbers your actual licensed
      revenue source can sustain, and get that source's numbers in writing
      from the partner.
- [ ] **Swap the payment gateway.** Replace `walletController.js`'s sandbox
      deposit flow with a real processor (Paystack/Flutterwave for NGN,
      Stripe for international cards) using their server-side verification
      webhooks — never trust a client-side "payment succeeded" call the way
      the sandbox flow currently does.
- [ ] **Withdrawal payout automation or a documented manual process** — right
      now "Mark Paid" is an admin honor-system click; connect it to your
      bank/payment-processor payout API or a documented manual disbursement
      SOP with dual sign-off.
- [ ] **Secrets.** Generate a strong, unique `JWT_SECRET`; never reuse the
      example. Store `.env` outside version control (already gitignored —
      verify before pushing).
- [ ] **Rate limiting / WAF** in front of `/api/auth/*` beyond the basic
      limiter included here, plus CAPTCHA on registration if abuse becomes an
      issue.
- [ ] **Email verification** — `email_verified` exists in the schema but is
      not enforced; wire up a transactional email provider before relying on
      it.
- [ ] **Backups** — automated Postgres backups (point-in-time recovery,
      ideally) before any real balances exist.
- [ ] **Load test the ROI cron** — if you have thousands of investments due
      the same night, `runWeeklyROI` currently processes them serially inside
      individual transactions; batch/paginate if that becomes slow.
- [ ] **Independent security review** of the auth, wallet, and admin-adjust
      endpoints given they move money.
- [ ] **Terms of Service / risk disclosures** shown at signup, written by
      counsel, that plainly state the investment risk.

None of the above is optional if real Naira (or any other currency) is going
to move through this system.
