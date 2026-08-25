const { query } = require('../config/db');
const { ok, fail } = require('../utils/helpers');

exports.listPlans = async (req, res) => {
  const { rows } = await query(
    `SELECT * FROM plans WHERE active = true ORDER BY sort_order ASC, min_amount ASC`
  );
  return ok(res, rows);
};

// ── ADMIN ──
exports.adminListPlans = async (req, res) => {
  const { rows } = await query(`SELECT * FROM plans ORDER BY sort_order ASC, min_amount ASC`);
  return ok(res, rows);
};

exports.adminCreatePlan = async (req, res) => {
  const { name, weeklyRoiPct, minAmount, maxAmount, songsPerDay, durationWeeks, isFeatured, sortOrder } = req.body;
  if (!name || weeklyRoiPct == null || minAmount == null) {
    return fail(res, 'name, weeklyRoiPct and minAmount are required', 422);
  }
  const { rows } = await query(
    `INSERT INTO plans (name, weekly_roi_pct, min_amount, max_amount, songs_per_day, duration_weeks, is_featured, sort_order)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [name, weeklyRoiPct, minAmount, maxAmount || null, songsPerDay || 1, durationWeeks || 12, !!isFeatured, sortOrder || 0]
  );
  return ok(res, rows[0], 'Plan created', 201);
};

exports.adminUpdatePlan = async (req, res) => {
  const { id } = req.params;
  const fields = req.body;
  const map = {
    name: 'name', weeklyRoiPct: 'weekly_roi_pct', minAmount: 'min_amount', maxAmount: 'max_amount',
    songsPerDay: 'songs_per_day', durationWeeks: 'duration_weeks', isFeatured: 'is_featured',
    active: 'active', sortOrder: 'sort_order',
  };
  const sets = [];
  const values = [];
  let i = 1;
  for (const [k, col] of Object.entries(map)) {
    if (fields[k] !== undefined) {
      sets.push(`${col} = $${i++}`);
      values.push(fields[k]);
    }
  }
  if (!sets.length) return fail(res, 'No fields to update', 422);
  values.push(id);
  const { rows } = await query(`UPDATE plans SET ${sets.join(', ')} WHERE id = $${i} RETURNING *`, values);
  if (!rows.length) return fail(res, 'Plan not found', 404);
  return ok(res, rows[0], 'Plan updated');
};

exports.adminDeletePlan = async (req, res) => {
  const { id } = req.params;
  await query('UPDATE plans SET active = false WHERE id = $1', [id]);
  return ok(res, null, 'Plan deactivated');
};
