const { query, withTransaction } = require('../config/db');
const { ok, fail, addWeeks } = require('../utils/helpers');

class AppError extends Error {
  constructor(message, status = 422) {
    super(message);
    this.status = status;
  }
}

// Core logic shared by the user-initiated route and the admin
// "act on behalf of a user" route.
async function createInvestment(userId, { planId, amount }) {
  if (!planId || !amount) throw new AppError('planId and amount are required');
  const amt = Number(amount);
  if (!(amt > 0)) throw new AppError('Invalid amount');

  const planRes = await query('SELECT * FROM plans WHERE id = $1 AND active = true', [planId]);
  if (!planRes.rows.length) throw new AppError('Plan not found', 404);
  const plan = planRes.rows[0];

  if (amt < Number(plan.min_amount)) throw new AppError(`Minimum for ${plan.name} is ₦${plan.min_amount}`);
  if (plan.max_amount && amt > Number(plan.max_amount)) throw new AppError(`Maximum for ${plan.name} is ₦${plan.max_amount}`);

  const walletRes = await query('SELECT * FROM wallets WHERE user_id = $1 FOR UPDATE', [userId]);
  const wallet = walletRes.rows[0];
  if (!wallet) throw new AppError('User wallet not found', 404);
  if (Number(wallet.balance) < amt) throw new AppError('Insufficient wallet balance. Please deposit first.');

  return withTransaction(async (client) => {
    await client.query('UPDATE wallets SET balance = balance - $1, updated_at = now() WHERE user_id = $2', [amt, userId]);

    const nextPayout = addWeeks(new Date(), 1);
    const { rows } = await client.query(
      `INSERT INTO investments (user_id, plan_id, amount, weekly_roi_pct, songs_per_day, duration_weeks, next_payout_date)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [userId, plan.id, amt, plan.weekly_roi_pct, plan.songs_per_day, plan.duration_weeks, nextPayout]
    );

    await client.query(
      `INSERT INTO transactions (user_id, type, amount, status, reference, method)
       VALUES ($1,'investment',$2,'completed',$3,'wallet')`,
      [userId, amt, `INV-${rows[0].id.slice(0, 8).toUpperCase()}`]
    );

    return rows[0];
  });
}

exports.invest = async (req, res) => {
  try {
    const investment = await createInvestment(req.user.id, req.body);
    return ok(res, investment, 'Investment created. Weekly ROI begins next payout cycle.', 201);
  } catch (err) {
    if (err instanceof AppError) return fail(res, err.message, err.status);
    console.error(err);
    return fail(res, 'Investment failed', 500);
  }
};

// ── ADMIN: invest on behalf of a user ──
exports.adminInvestForUser = async (req, res) => {
  try {
    const investment = await createInvestment(req.params.id, req.body);
    return ok(res, investment, 'Investment created on behalf of user.', 201);
  } catch (err) {
    if (err instanceof AppError) return fail(res, err.message, err.status);
    console.error(err);
    return fail(res, 'Investment failed', 500);
  }
};

exports.myInvestments = async (req, res) => {
  const { rows } = await query(
    `SELECT i.*, p.name AS plan_name FROM investments i
     JOIN plans p ON p.id = i.plan_id
     WHERE i.user_id = $1 ORDER BY i.created_at DESC`,
    [req.user.id]
  );
  return ok(res, rows);
};

exports.adminAllInvestments = async (req, res) => {
  const { rows } = await query(
    `SELECT i.*, p.name AS plan_name, u.full_name, u.email
     FROM investments i
     JOIN plans p ON p.id = i.plan_id
     JOIN users u ON u.id = i.user_id
     ORDER BY i.created_at DESC LIMIT 500`
  );
  return ok(res, rows);
};

module.exports.createInvestment = createInvestment;
module.exports.AppError = AppError;
