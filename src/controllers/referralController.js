const { query } = require('../config/db');
const { ok } = require('../utils/helpers');

exports.myReferrals = async (req, res) => {
  const userId = req.user.id;
  const { rows } = await query(
    `SELECT r.*, u.full_name, u.email, u.created_at AS joined_at
     FROM referrals r JOIN users u ON u.id = r.referred_id
     WHERE r.referrer_id = $1 ORDER BY r.created_at DESC`,
    [userId]
  );
  const userRes = await query('SELECT referral_code FROM users WHERE id = $1', [userId]);
  const totalRes = await query(
    `SELECT COUNT(*)::int AS count, COALESCE(SUM(bonus_paid),0) AS total_earned
     FROM referrals WHERE referrer_id = $1`,
    [userId]
  );
  return ok(res, {
    referralCode: userRes.rows[0].referral_code,
    referrals: rows,
    totalReferred: totalRes.rows[0].count,
    totalEarned: totalRes.rows[0].total_earned,
  });
};
