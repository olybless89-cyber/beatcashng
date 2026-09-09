# Beatcash NG — Music Investment Platform

Node.js + Express + PostgreSQL: full user and admin functionality, wallet,
investment plans, weekly ROI engine, daily music "listen" tasks, referrals,
and a built-in webmail/notification system.

**Design:** gold / black / white brand throughout (`public/css/style.css`).
A small amount of red/green is kept only for pass/fail states (approve vs.
reject, success vs. error toasts) — money figures are gold, counts are
white, destructive actions get a thin red border. Every interactive element
(buttons, nav links, tabs, table rows, inputs) has visible hover, active/
pressed, and keyboard-focus states, and user rows in the admin Users table
are click-anywhere to open the Manage panel, not just the button.

**Payment methods:** four deposit channels — Card (instant checkout via the
built-in Beatcash Pay modal), Bank Transfer (manual proof-of-payment,
admin-reviewed), BTC, and Stablecoin/USDT (the latter two are also manual:
admin pastes a receiving wallet address in Settings, the user sends funds
and submits the amount + an optional tx hash, and it lands in the same
Deposits review queue as bank transfer). Admin → Settings → Payment Methods
has an on/off toggle for each; Admin → Settings → Crypto Wallet Addresses is
where you paste the BTC/USDT addresses users will see (USDT defaults to the
Beatcash ETH-network address unless changed); Admin → Settings → Bank Account
(Receiving) is where you set the account number/name/bank users see on the
Bank Transfer tab (defaults: 6504736034 · Amadu Abdulfata · Providus
Bank). Disabling a method immediately removes its tab from the user Wallet
page and blocks the corresponding API route (403) even if a request is sent
directly. All are stored as JSONB rows in `settings` (`payment_methods`,
`crypto_wallets`, `bank_account`).

**Email & notifications (built-in webmail + optional Resend):)** the platform has its
own mail system — a `mail_messages` row is created for every message and is
delivered instantly to the recipient's mailbox:

- Users see theirs in **Dashboard → Messages** (unread badge included) and can
  message support from there..
- Admins get a full **Mailbox** in the admin dashboard(inbox/sent tabs, unread
  badge, read view, reply, and compose-to-any-user)— every platform activity
  (registrations, deposits, withdrawals, investments, ROI payouts, contact-form
  submissions, user support messages) lands there automatically..
- The public **Contact Us** form on the landing page posts straight into the admin
  mailbox..
- **Optional real-inbox delivery via Resend:** set `RESEND_API_KEY` (and optional
  `EMAIL_FROM` from a verified Resend domain, e.g. `no-reply@beatcashng.com`) and
  every webmail message is also emailed to the recipient's real email inbox..
  Sending is best-effort — if Resend is unset or fails, the built-in webmail still
  works normally and nothing breaks..

`src/utils/mailer.js` exposes the helpers (`notifyUser`, `notifyAdmins`,
`sendUserMail`, `forwardContactMessage`); all sends are best-effort so a
mail problem can never break the action that triggered it.

---

## 1. What's included

**User-facing**
- Register / login (JWT auth), profile
- Wallet: balance, deposit (card checkout, bank-transfer proof upload, or
  BTC/stablecoin transfer to an admin-configured wallet address),
  withdrawal requests
- Investment plans (Starter / Growth / Elite) and investing from wallet
  balance
- Daily music-listening tasks that gate weekly ROI eligibility
- Referral link + commission tracking
- Messages inbox (notifications + two-way mail with the admin team)
- Full transaction history

**Admin-facing**
- Dashboard: platform-wide stats (users, wallet balances, active capital,
  ROI paid, pending queues)
- Mailbox: receive and send webmail to/from users (see above)
- User management: search, suspend/ban/activate, manual wallet adjustments
- Deposit review queue (approve/reject, view proof of payment)
- Withdrawal review queue (approve → paid, or reject with refund)
- Investment plan CRUD (name, weekly ROI %, min/max, songs/day, duration)
- Song catalog CRUD (the daily listening tasks)
- ROI engine: dry-run preview or manual trigger (also runs automatically via
  cron, daily at 01:00 server time)
- Settings (payment methods, crypto wallet addresses) and a full audit log
  of admin actions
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
  `amount × weekly_roi_pct` to their wallet; if not, the cycle rolls over
  with no payout. Investments complete after `duration_weeks` cycles. Both
  outcomes are mailed to the user via webmail.

---

## 2. Local setup

```bash
cd beatcashng
cp .env.example .env        # edit values as needed
npm install
npm run migrate             # creates all tables in Postgres
npm run seed                # creates admin user, plans, songs
npm run dev                 # or: npm start
```

App runs at `http://localhost:4000`. Static frontend is served from
`/public`; API is under `/api/*`.

**Requires PostgreSQL running locally** (or point `DATABASE_URL` at any
Postgres instance). Default `.env.example` assumes a `beatcash` role/database
with password `beatcash` — create it with:

```sql
CREATE ROLE beatcash LOGIN PASSWORD 'beatcash';
CREATE DATABASE beatcash OWNER beatcash;
```

**Seeded login**
- Admin: value of `ADMIN_EMAIL` / `ADMIN_PASSWORD` in `.env` (defaults to
  `admin@beatcash.ng` / `ChangeMe123!` — change this before sharing the app!)

---

## 3. End-to-end flow to test manually

1. Register a new user at `/login.html?tab=register` (optionally with a
   referral code from another user's Referrals page). The welcome message
   lands in **Dashboard → Messages** and the admin gets a mailbox
   notification.
2. Sign in, go to **Wallet → Deposit**, use the card checkout. Balance
   updates immediately. Try the **Bank Transfer**, **BTC**, and
   **Stablecoin** tabs too (the latter two need a wallet address configured
   first) — as admin you can disable any of the four from
   **Settings → Payment Methods** and confirm the matching tab disappears
   from this page.
2a. As admin, go to **Settings → Crypto Wallet Addresses** to review/change
    the default USDT (ETH network) address or paste a BTC address, and
    **Settings → Bank Account (Receiving)** to edit the account number/name/bank
    users see on the Bank Transfer tab (both come pre-filled with defaults).
3. Go to **Investment Plans**, invest an amount inside a plan's range. Wallet
   balance is debited (checked atomically inside the DB transaction), an
   `investments` row is created with `next_payout_date = today + 7 days`,
   and both user and admin are notified by webmail.
4. Go to **Daily Music Tasks**, "play" the required number of songs — each
   completion is logged once per song per day.
5. As admin (`/admin/dashboard.html`), go to **ROI Engine → Dry Run** to
   preview, then **Run ROI Engine Now**. In real operation this fires nightly
   via cron; for testing you can manually backdate `next_payout_date` in
   `investments` to `CURRENT_DATE` via SQL to force a cycle due today.
6. Confirm the user's wallet balance and `total_roi_earned` increased (if
   they met the 70% task-completion bar) and that both payout and deferral
   produce a webmail notification.
7. As the user, request a **Withdrawal** — funds are held immediately, and
   both sides are notified.
8. As admin, go to **Withdrawals**, Approve, then Mark Paid.
9. Check **Admin → Audit Log** to confirm every admin action was recorded.
10. Check **Admin → Mailbox** and the user's **Messages** to confirm each
    step generated mail, and try a reply from the admin side.

---

## 4. Architecture

```
src/
  app.js            Express app, middleware, route mounting
  server.js         Entry point: DB connectivity check, cron schedule, listen
  config/db.js      pg Pool + transaction helper
  middleware/       auth (JWT), upload (multer, proof-of-payment)
  controllers/      auth, plans, investments, wallet, songs, referrals,
                    mail, admin
  routes/           auth, user, admin, public (plans + contact form)
  jobs/roiEngine.js Weekly ROI payout engine
  utils/mailer.js   Built-in webmail service (notifyUser / notifyAdmins / …)
  utils/helpers.js  referral codes, references, money rounding, res helpers
db/schema.sql        Full Postgres schema (users, wallets, plans,
                      investments, songs, listens, transactions, deposits,
                      withdrawals, referrals, mail_messages, settings,
                      audit_logs)
scripts/migrate.js   Applies schema.sql
scripts/seed.js      Seeds admin user, plans, songs
public/               Static frontend (vanilla HTML/CSS/JS)
  index.html          Landing page (with working contact form)
  login.html          Sign in / register
  dashboard.html      User app (wallet, plans, tasks, messages, …)
  admin/dashboard.html Admin console (incl. Mailbox)
```

All money fields are `NUMERIC(16,2)` in Postgres — no floating-point drift.
Every balance-changing action is wrapped in a DB transaction
(`withTransaction`), and the invest-time balance check happens inside the
transaction with a row lock, so a crash mid-request or a double-click can't
leave a wallet balance and its transaction log out of sync or overdrawn.

---

## 5. Production notes

- Generate a strong, unique `JWT_SECRET`; never reuse the example. Keep
  `.env` out of version control (already gitignored — verify before pushing).
- Change the seeded admin password immediately.
- Put a real card processor behind `walletController.js`'s card flow
  (Paystack/Flutterwave for NGN) when you are ready for processor-settled
  card payments, using server-side webhook verification.
- Withdrawal "Mark Paid" is an admin action; connect it to your bank/payout
  API or run a documented manual disbursement SOP with dual sign-off.
- Set up automated Postgres backups before real balances exist.
