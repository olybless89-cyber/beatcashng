-- Beatcash NG — PostgreSQL schema
-- Run via `npm run migrate`

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ── USERS ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS users (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name       VARCHAR(120) NOT NULL,
  email           VARCHAR(160) UNIQUE NOT NULL,
  phone           VARCHAR(30),
  password_hash   TEXT NOT NULL,
  role            VARCHAR(20) NOT NULL DEFAULT 'user', -- 'user' | 'admin'
  status          VARCHAR(20) NOT NULL DEFAULT 'active', -- 'active' | 'suspended' | 'banned'
  referral_code   VARCHAR(20) UNIQUE NOT NULL,
  referred_by     UUID REFERENCES users(id),
  email_verified  BOOLEAN NOT NULL DEFAULT false,
  last_login_at   TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ── WALLETS ──────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS wallets (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  balance           NUMERIC(16,2) NOT NULL DEFAULT 0,       -- withdrawable balance
  total_deposited   NUMERIC(16,2) NOT NULL DEFAULT 0,
  total_withdrawn   NUMERIC(16,2) NOT NULL DEFAULT 0,
  total_roi_earned  NUMERIC(16,2) NOT NULL DEFAULT 0,
  total_referral_earned NUMERIC(16,2) NOT NULL DEFAULT 0,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ── PLANS ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS plans (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name              VARCHAR(60) NOT NULL,
  weekly_roi_pct    NUMERIC(5,2) NOT NULL,   -- e.g. 4.00 for 4%/week
  min_amount        NUMERIC(16,2) NOT NULL,
  max_amount        NUMERIC(16,2),           -- null = no cap
  songs_per_day     INT NOT NULL DEFAULT 1,
  duration_weeks    INT NOT NULL DEFAULT 12, -- plan lifecycle length
  is_featured       BOOLEAN NOT NULL DEFAULT false,
  active            BOOLEAN NOT NULL DEFAULT true,
  sort_order        INT NOT NULL DEFAULT 0,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ── INVESTMENTS ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS investments (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_id           UUID NOT NULL REFERENCES plans(id),
  amount            NUMERIC(16,2) NOT NULL,
  weekly_roi_pct    NUMERIC(5,2) NOT NULL,       -- snapshot at time of investment
  songs_per_day     INT NOT NULL,
  status            VARCHAR(20) NOT NULL DEFAULT 'active', -- 'active'|'completed'|'cancelled'
  weeks_paid        INT NOT NULL DEFAULT 0,
  duration_weeks    INT NOT NULL,
  start_date        DATE NOT NULL DEFAULT CURRENT_DATE,
  next_payout_date  DATE NOT NULL,
  last_payout_at    TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ── SONGS (catalog for daily listening tasks) ───────────────────────
CREATE TABLE IF NOT EXISTS songs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title         VARCHAR(160) NOT NULL,
  artist        VARCHAR(160) NOT NULL,
  cover_emoji   VARCHAR(10) DEFAULT '🎵',
  audio_url     TEXT,               -- optional real audio file
  duration_secs INT NOT NULL DEFAULT 30,
  active        BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ── DAILY LISTEN LOGS (task completion, gates ROI eligibility) ──────
CREATE TABLE IF NOT EXISTS listens (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  song_id       UUID NOT NULL REFERENCES songs(id),
  listen_date   DATE NOT NULL DEFAULT CURRENT_DATE,
  completed_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, song_id, listen_date)
);

-- ── TRANSACTIONS (single ledger for everything money-related) ──────
CREATE TABLE IF NOT EXISTS transactions (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type          VARCHAR(24) NOT NULL, -- 'deposit'|'withdrawal'|'roi'|'referral_bonus'|'investment'|'adjustment'
  amount        NUMERIC(16,2) NOT NULL,
  status        VARCHAR(20) NOT NULL DEFAULT 'pending', -- 'pending'|'completed'|'failed'|'rejected'
  reference     VARCHAR(80) UNIQUE,
  method        VARCHAR(30),           -- 'card'|'bank_transfer'|'manual_proof'|'btc'|'stablecoin'|'wallet'|'admin'
  meta          JSONB DEFAULT '{}',
  admin_note    TEXT,
  processed_by  UUID REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ── DEPOSITS (funding requests, incl. manual proof-of-payment) ─────
CREATE TABLE IF NOT EXISTS deposits (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  transaction_id  UUID REFERENCES transactions(id),
  amount          NUMERIC(16,2) NOT NULL,
  method          VARCHAR(30) NOT NULL, -- 'card'|'manual_proof'|'btc'|'stablecoin'
  proof_url       TEXT,
  status          VARCHAR(20) NOT NULL DEFAULT 'pending', -- 'pending'|'approved'|'rejected'
  reviewed_by     UUID REFERENCES users(id),
  reviewed_at     TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ── WITHDRAWALS ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS withdrawals (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  transaction_id  UUID REFERENCES transactions(id),
  amount          NUMERIC(16,2) NOT NULL,
  bank_name       VARCHAR(80),
  account_number  VARCHAR(20),
  account_name    VARCHAR(120),
  status          VARCHAR(20) NOT NULL DEFAULT 'pending', -- 'pending'|'approved'|'rejected'|'paid'
  reviewed_by     UUID REFERENCES users(id),
  reviewed_at     TIMESTAMPTZ,
  admin_note      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ── REFERRALS ────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS referrals (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  referred_id     UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  commission_pct  NUMERIC(5,2) NOT NULL DEFAULT 5,
  bonus_paid      NUMERIC(16,2) NOT NULL DEFAULT 0,
  status          VARCHAR(20) NOT NULL DEFAULT 'pending', -- 'pending'|'paid'
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ── NOTIFICATIONS ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS notifications (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title       VARCHAR(160) NOT NULL,
  body        TEXT,
  read        BOOLEAN NOT NULL DEFAULT false,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ── MAIL (built-in webmail — no external email provider) ────────────
-- Every platform activity drops a message here: users see theirs in
-- Dashboard → Messages, admins see everything addressed to them in
-- Admin → Mailbox, and admins can compose/reply from the same place.
CREATE TABLE IF NOT EXISTS mail_messages (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_id       UUID REFERENCES users(id) ON DELETE SET NULL, -- null = system / guest
  sender_name     VARCHAR(120) NOT NULL DEFAULT 'Beatcash NG',
  sender_email    VARCHAR(160),                -- set for guest contact-form mail
  recipient_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject         VARCHAR(200) NOT NULL,
  body            TEXT NOT NULL,
  category        VARCHAR(30) NOT NULL DEFAULT 'message', -- 'notification'|'message'|'contact'
  is_read         BOOLEAN NOT NULL DEFAULT false,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ── PLATFORM SETTINGS (admin-editable) ──────────────────────────────
CREATE TABLE IF NOT EXISTS settings (
  key         VARCHAR(60) PRIMARY KEY,
  value       JSONB NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ── ADMIN AUDIT LOG ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS audit_logs (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id    UUID REFERENCES users(id),
  action      VARCHAR(80) NOT NULL,
  target_type VARCHAR(40),
  target_id   UUID,
  meta        JSONB DEFAULT '{}',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_transactions_user ON transactions(user_id);
CREATE INDEX IF NOT EXISTS idx_transactions_type_status ON transactions(type, status);
CREATE INDEX IF NOT EXISTS idx_investments_user ON investments(user_id);
CREATE INDEX IF NOT EXISTS idx_investments_status_payout ON investments(status, next_payout_date);
CREATE INDEX IF NOT EXISTS idx_listens_user_date ON listens(user_id, listen_date);
CREATE INDEX IF NOT EXISTS idx_deposits_status ON deposits(status);
CREATE INDEX IF NOT EXISTS idx_withdrawals_status ON withdrawals(status);
CREATE INDEX IF NOT EXISTS idx_mail_recipient ON mail_messages(recipient_id, is_read, created_at);
