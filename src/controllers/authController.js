const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { query, withTransaction } = require('../config/db');
const { genReferralCode, ok, fail } = require('../utils/helpers');
const mail = require('../utils/mailer');

function signToken(user) {
  return jwt.sign({ sub: user.id, role: user.role }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || '7d',
  });
}

exports.register = async (req, res) => {
  try {
    const { fullName, email, phone, password, referralCode } = req.body;
    if (!fullName || !email || !password) {
      return fail(res, 'Full name, email and password are required', 422);
    }
    if (password.length < 6) {
      return fail(res, 'Password must be at least 6 characters', 422);
    }

    const existing = await query('SELECT id FROM users WHERE email = $1', [email.toLowerCase()]);
    if (existing.rows.length) return fail(res, 'Email is already registered', 409);

    let referredBy = null;
    if (referralCode) {
      const ref = await query('SELECT id FROM users WHERE referral_code = $1', [referralCode.toUpperCase()]);
      if (ref.rows.length) referredBy = ref.rows[0].id;
    }

    const passwordHash = await bcrypt.hash(password, 10);
    let code = genReferralCode();
    // ensure uniqueness
    for (let i = 0; i < 5; i++) {
      const dupe = await query('SELECT id FROM users WHERE referral_code = $1', [code]);
      if (!dupe.rows.length) break;
      code = genReferralCode();
    }

    const user = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO users (full_name, email, phone, password_hash, referral_code, referred_by)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, full_name, email, role, referral_code`,
        [fullName, email.toLowerCase(), phone || null, passwordHash, code, referredBy]
      );
      const newUser = rows[0];
      await client.query('INSERT INTO wallets (user_id) VALUES ($1)', [newUser.id]);
      if (referredBy) {
        await client.query(
          `INSERT INTO referrals (referrer_id, referred_id, commission_pct)
           VALUES ($1,$2,$3)`,
          [referredBy, newUser.id, Number(process.env.REFERRAL_COMMISSION_PCT || 5)]
        );
      }
      return newUser;
    });

    const token = signToken(user);

    // Welcome message in the user's built-in mailbox, plus a heads-up to
    // the admin team — best-effort, never blocks registration.
    mail.notifyUser(
      user.id,
      'Welcome to Beatcash NG 🎵',
      `Hi ${user.full_name},\n\nWelcome to Beatcash — your account is ready.\n\nHere's how to get started:\n1. Fund your wallet from the Wallet page (card, bank transfer or crypto).\n2. Pick an investment plan that fits your budget.\n3. Complete your daily music tasks to stay eligible for weekly ROI.\n\nYour personal referral code is ${user.referral_code} — share it and earn a commission on every referred investor's first deposit.\n\nHappy earning!\nThe Beatcash Team`
    );
    mail.notifyAdmins(
      `New registration: ${user.full_name}`,
      `A new user just registered.\n\nName: ${user.full_name}\nEmail: ${user.email}\nReferral code: ${user.referral_code}`
    );

    return ok(res, { token, user }, 'Registration successful', 201);
  } catch (err) {
    console.error(err);
    return fail(res, 'Registration failed', 500);
  }
};

exports.login = async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return fail(res, 'Email and password are required', 422);

    const { rows } = await query('SELECT * FROM users WHERE email = $1', [email.toLowerCase()]);
    if (!rows.length) return fail(res, 'Invalid credentials', 401);

    const user = rows[0];
    const match = await bcrypt.compare(password, user.password_hash);
    if (!match) return fail(res, 'Invalid credentials', 401);
    if (user.status !== 'active') return fail(res, `Account is ${user.status}`, 403);

    await query('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]);

    const token = signToken(user);
    delete user.password_hash;
    return ok(res, { token, user }, 'Login successful');
  } catch (err) {
    console.error(err);
    return fail(res, 'Login failed', 500);
  }
};

exports.me = async (req, res) => {
  const { rows } = await query(
    `SELECT u.id, u.full_name, u.email, u.phone, u.role, u.referral_code, u.created_at,
            w.balance, w.total_deposited, w.total_withdrawn, w.total_roi_earned, w.total_referral_earned
     FROM users u JOIN wallets w ON w.user_id = u.id WHERE u.id = $1`,
    [req.user.id]
  );
  return ok(res, rows[0]);
};
