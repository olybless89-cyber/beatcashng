const { query, withTransaction } = require('../config/db');
const { ok, fail, genReference } = require('../utils/helpers');
const { runWeeklyROI } = require('../jobs/roiEngine');
const mail = require('../utils/mailer');

async function logAction(adminId, action, targetType, targetId, meta = {}) {
  await query(
    `INSERT INTO audit_logs (admin_id, action, target_type, target_id, meta) VALUES ($1,$2,$3,$4,$5)`,
    [adminId, action, targetType, targetId, JSON.stringify(meta)]
  );
}

// ── DASHBOARD ────────────────────────────────────────────────────────
exports.dashboard = async (req, res) => {
  const [users, wallets, deposits, withdrawals, investments, roiPaid] = await Promise.all([
    query(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status='active')::int AS active FROM users WHERE role='user'`),
    query(`SELECT COALESCE(SUM(balance),0) AS total_balance FROM wallets`),
    query(`SELECT COUNT(*) FILTER (WHERE status='pending')::int AS pending, COALESCE(SUM(amount) FILTER (WHERE status='approved'),0) AS total_approved FROM deposits`),
    query(`SELECT COUNT(*) FILTER (WHERE status='pending')::int AS pending, COALESCE(SUM(amount) FILTER (WHERE status='paid'),0) AS total_paid FROM withdrawals`),
    query(`SELECT COUNT(*) FILTER (WHERE status='active')::int AS active, COALESCE(SUM(amount) FILTER (WHERE status='active'),0) AS active_capital FROM investments`),
    query(`SELECT COALESCE(SUM(amount),0) AS total FROM transactions WHERE type='roi' AND status='completed'`),
  ]);

  const recentTxns = await query(
    `SELECT t.*, u.full_name, u.email FROM transactions t JOIN users u ON u.id = t.user_id
     ORDER BY t.created_at DESC LIMIT 15`
  );

  return ok(res, {
    users: users.rows[0],
    walletTotalBalance: wallets.rows[0].total_balance,
    deposits: deposits.rows[0],
    withdrawals: withdrawals.rows[0],
    investments: investments.rows[0],
    totalRoiPaid: roiPaid.rows[0].total,
    recentTransactions: recentTxns.rows,
  });
};

// ── USERS ────────────────────────────────────────────────────────────
exports.listUsers = async (req, res) => {
  const { search = '', status } = req.query;
  const clauses = ["role = 'user'"];
  const values = [];
  let i = 1;
  if (search) {
    clauses.push(`(full_name ILIKE $${i} OR email ILIKE $${i})`);
    values.push(`%${search}%`);
    i += 1;
  }
  if (status) {
    clauses.push(`status = $${i}`);
    values.push(status);
    i += 1;
  }
  const { rows } = await query(
    `SELECT u.id, u.full_name, u.email, u.phone, u.status, u.created_at, u.last_login_at,
            w.balance, w.total_deposited, w.total_withdrawn, w.total_roi_earned
     FROM users u JOIN wallets w ON w.user_id = u.id
     WHERE ${clauses.join(' AND ')}
     ORDER BY u.created_at DESC LIMIT 500`,
    values
  );
  return ok(res, rows);
};

exports.getUser = async (req, res) => {
  const { id } = req.params;
  const userRes = await query(
    `SELECT u.id, u.full_name, u.email, u.phone, u.status, u.role, u.created_at,
            w.* FROM users u JOIN wallets w ON w.user_id = u.id WHERE u.id = $1`,
    [id]
  );
  if (!userRes.rows.length) return fail(res, 'User not found', 404);
  const investments = await query(`SELECT i.*, p.name AS plan_name FROM investments i JOIN plans p ON p.id=i.plan_id WHERE i.user_id=$1 ORDER BY created_at DESC`, [id]);
  const txns = await query(`SELECT * FROM transactions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100`, [id]);
  return ok(res, { user: userRes.rows[0], investments: investments.rows, transactions: txns.rows });
};

exports.updateUserStatus = async (req, res) => {
  const { id } = req.params;
  const { status } = req.body;
  if (!['active', 'suspended', 'banned'].includes(status)) return fail(res, 'Invalid status', 422);
  await query('UPDATE users SET status = $1, updated_at = now() WHERE id = $2', [status, id]);
  await logAction(req.user.id, 'update_user_status', 'user', id, { status });
  return ok(res, null, `User status set to ${status}`);
};

exports.adjustWallet = async (req, res) => {
  const { id } = req.params;
  const { amount, reason } = req.body;
  const amt = Number(amount);
  if (!amt) return fail(res, 'amount is required (can be negative)', 422);

  await withTransaction(async (client) => {
    await client.query('UPDATE wallets SET balance = balance + $1, updated_at = now() WHERE user_id = $2', [amt, id]);
    await client.query(
      `INSERT INTO transactions (user_id, type, amount, status, reference, method, meta, processed_by)
       VALUES ($1,'adjustment',$2,'completed',$3,'admin',$4,$5)`,
      [id, amt, `ADJ-${Date.now()}`, JSON.stringify({ reason: reason || 'Manual adjustment' }), req.user.id]
    );
  });
  await logAction(req.user.id, 'wallet_adjustment', 'user', id, { amount: amt, reason });
  mail.notifyUser(
    id,
    `Wallet ${amt >= 0 ? 'credit' : 'debit'} of ${mail.fmtNaira(Math.abs(amt))}`,
    `Hi,\n\nYour Beatcash wallet has been ${amt >= 0 ? 'credited' : 'debited'} with ${mail.fmtNaira(Math.abs(amt))} by the admin team.\nReason: ${reason || 'Manual adjustment'}\n\nIf you did not expect this, reply to this message or contact support.`
  );
  return ok(res, null, 'Wallet adjusted');
};

// ── DEPOSITS ─────────────────────────────────────────────────────────
exports.listDeposits = async (req, res) => {
  const { status = 'pending' } = req.query;
  const { rows } = await query(
    `SELECT d.*, u.full_name, u.email FROM deposits d JOIN users u ON u.id = d.user_id
     WHERE d.status = $1 ORDER BY d.created_at DESC LIMIT 300`,
    [status]
  );
  return ok(res, rows);
};

exports.reviewDeposit = async (req, res) => {
  const { id } = req.params;
  const { action, note } = req.body; // 'approve' | 'reject'
  if (!['approve', 'reject'].includes(action)) return fail(res, 'action must be approve or reject', 422);

  const depRes = await query('SELECT * FROM deposits WHERE id = $1 AND status = $2', [id, 'pending']);
  if (!depRes.rows.length) return fail(res, 'Pending deposit not found', 404);
  const dep = depRes.rows[0];

  let referralBonus = null;
  await withTransaction(async (client) => {
    if (action === 'approve') {
      await client.query(`UPDATE deposits SET status = 'approved', reviewed_by = $1, reviewed_at = now() WHERE id = $2`, [req.user.id, id]);
      await client.query(`UPDATE transactions SET status = 'completed', updated_at = now(), admin_note = $1 WHERE id = $2`, [note || null, dep.transaction_id]);
      await client.query(
        `UPDATE wallets SET balance = balance + $1, total_deposited = total_deposited + $1, updated_at = now() WHERE user_id = $2`,
        [dep.amount, dep.user_id]
      );
      const refRes = await client.query(`SELECT * FROM referrals WHERE referred_id = $1 AND status = 'pending'`, [dep.user_id]);
      if (refRes.rows.length) {
        const ref = refRes.rows[0];
        const bonus = (Number(dep.amount) * Number(ref.commission_pct)) / 100;
        await client.query('UPDATE wallets SET balance = balance + $1, total_referral_earned = total_referral_earned + $1, updated_at = now() WHERE user_id = $2', [bonus, ref.referrer_id]);
        await client.query(
          `INSERT INTO transactions (user_id, type, amount, status, reference, method) VALUES ($1,'referral_bonus',$2,'completed',$3,'wallet')`,
          [ref.referrer_id, bonus, `REF-${Date.now()}`]
        );
        await client.query(`UPDATE referrals SET status = 'paid', bonus_paid = $1 WHERE id = $2`, [bonus, ref.id]);
        referralBonus = { referrerId: ref.referrer_id, bonus };
      }
    } else {
      await client.query(`UPDATE deposits SET status = 'rejected', reviewed_by = $1, reviewed_at = now() WHERE id = $2`, [req.user.id, id]);
      await client.query(`UPDATE transactions SET status = 'rejected', updated_at = now(), admin_note = $1 WHERE id = $2`, [note || null, dep.transaction_id]);
    }
  });

  await logAction(req.user.id, `deposit_${action}`, 'deposit', id, { note });
  if (referralBonus) {
    mail.notifyUser(
      referralBonus.referrerId,
      `Referral bonus earned — ${mail.fmtNaira(referralBonus.bonus)}`,
      `Hi,\n\nGreat news — a user you referred just had their first deposit approved. Your referral bonus of ${mail.fmtNaira(referralBonus.bonus)} has been credited to your wallet.`
    );
  }
  mail.notifyUser(
    dep.user_id,
    `Deposit ${action === 'approve' ? 'approved' : 'rejected'} — ${mail.fmtNaira(dep.amount)}`,
    action === 'approve'
      ? `Hi,\n\nYour deposit of ${mail.fmtNaira(dep.amount)} has been approved and your wallet has been credited.\n\nThank you for investing with Beatcash.`
      : `Hi,\n\nUnfortunately your deposit of ${mail.fmtNaira(dep.amount)} was rejected.${note ? `\nReason: ${note}` : ''}\n\nReply to this message or contact support if you believe this is a mistake.`
  );
  return ok(res, null, `Deposit ${action}d`);
};

// ── WITHDRAWALS ──────────────────────────────────────────────────────
exports.listWithdrawals = async (req, res) => {
  const { status = 'pending' } = req.query;
  const { rows } = await query(
    `SELECT w.*, u.full_name, u.email FROM withdrawals w JOIN users u ON u.id = w.user_id
     WHERE w.status = $1 ORDER BY w.created_at DESC LIMIT 300`,
    [status]
  );
  return ok(res, rows);
};

exports.reviewWithdrawal = async (req, res) => {
  const { id } = req.params;
  const { action, note } = req.body; // 'approve' | 'reject' | 'paid'
  if (!['approve', 'reject', 'paid'].includes(action)) return fail(res, 'Invalid action', 422);

  const wdRes = await query('SELECT * FROM withdrawals WHERE id = $1', [id]);
  if (!wdRes.rows.length) return fail(res, 'Withdrawal not found', 404);
  const wd = wdRes.rows[0];

  await withTransaction(async (client) => {
    if (action === 'reject') {
      // refund held balance
      await client.query('UPDATE wallets SET balance = balance + $1, updated_at = now() WHERE user_id = $2', [wd.amount, wd.user_id]);
      await client.query(`UPDATE withdrawals SET status = 'rejected', reviewed_by = $1, reviewed_at = now(), admin_note = $2 WHERE id = $3`, [req.user.id, note || null, id]);
      await client.query(`UPDATE transactions SET status = 'rejected', updated_at = now(), admin_note = $1 WHERE id = $2`, [note || null, wd.transaction_id]);
    } else if (action === 'approve') {
      await client.query(`UPDATE withdrawals SET status = 'approved', reviewed_by = $1, reviewed_at = now(), admin_note = $2 WHERE id = $3`, [req.user.id, note || null, id]);
    } else if (action === 'paid') {
      await client.query(`UPDATE withdrawals SET status = 'paid', reviewed_by = $1, reviewed_at = now(), admin_note = $2 WHERE id = $3`, [req.user.id, note || null, id]);
      await client.query(`UPDATE transactions SET status = 'completed', updated_at = now() WHERE id = $1`, [wd.transaction_id]);
      await client.query('UPDATE wallets SET total_withdrawn = total_withdrawn + $1, updated_at = now() WHERE user_id = $2', [wd.amount, wd.user_id]);
    }
  });

  await logAction(req.user.id, `withdrawal_${action}`, 'withdrawal', id, { note });

  const wdSubjects = {
    approve: `Withdrawal approved — ${mail.fmtNaira(wd.amount)}`,
    reject: `Withdrawal rejected — ${mail.fmtNaira(wd.amount)}`,
    paid: `Withdrawal paid — ${mail.fmtNaira(wd.amount)}`,
  };
  const wdBodies = {
    approve: `Hi,\n\nYour withdrawal request of ${mail.fmtNaira(wd.amount)} has been approved and is being processed for payout.${note ? `\nNote: ${note}` : ''}`,
    reject: `Hi,\n\nYour withdrawal request of ${mail.fmtNaira(wd.amount)} was rejected and the funds have been returned to your wallet.${note ? `\nReason: ${note}` : ''}`,
    paid: `Hi,\n\nYour withdrawal of ${mail.fmtNaira(wd.amount)} has been paid out to ${wd.bank_name} ${wd.account_number} (${wd.account_name}).\n\nThank you for investing with Beatcash.`,
  };
  mail.notifyUser(wd.user_id, wdSubjects[action], wdBodies[action]);
  return ok(res, null, { approve: 'Withdrawal approved', reject: 'Withdrawal rejected', paid: 'Withdrawal marked as paid' }[action]);
};

// ── ROI ENGINE (manual trigger, normally cron-driven) ───────────────
exports.triggerRoi = async (req, res) => {
  const dryRun = req.query.dryRun === 'true';
  const summary = await runWeeklyROI({ dryRun });
  await logAction(req.user.id, 'trigger_roi', 'system', null, summary);
  return ok(res, summary, dryRun ? 'Dry run complete' : 'ROI engine executed');
};

// ── SETTINGS ─────────────────────────────────────────────────────────
exports.getSettings = async (req, res) => {
  const { rows } = await query('SELECT * FROM settings');
  const map = {};
  rows.forEach((r) => { map[r.key] = r.value; });
  return ok(res, map);
};

exports.updateSetting = async (req, res) => {
  const { key } = req.params;
  const { value } = req.body;

  await query(
    `INSERT INTO settings (key, value, updated_at) VALUES ($1,$2, now())
     ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = now()`,
    [key, JSON.stringify(value)]
  );

  await logAction(req.user.id, 'update_setting', 'setting', null, { key, value });
  return ok(res, null, 'Setting updated');
};

exports.auditLogs = async (req, res) => {
  const { rows } = await query(
    `SELECT a.*, u.full_name AS admin_name FROM audit_logs a LEFT JOIN users u ON u.id = a.admin_id
     ORDER BY a.created_at DESC LIMIT 200`
  );
  return ok(res, rows);
};

// ── ACT-ON-BEHALF-OF-USER: every user action, performable manually by admin ──
// These exist so support staff can fully operate an account (e.g. a user paid
// by bank transfer outside the app, or asked support to invest for them).
// Every one of these writes an audit_logs entry naming the admin who did it.

// Manually credit a deposit to a user's wallet (e.g. confirmed bank transfer,
// support-assisted top-up). Unlike the pending deposit-review queue, this
// completes instantly since the admin is directly attesting to it.
exports.adminDepositForUser = async (req, res) => {
  const userId = req.params.id;
  const { amount, note, method } = req.body;
  const amt = Number(amount);
  if (!(amt > 0)) return fail(res, 'A positive amount is required', 422);

  const userRes = await query('SELECT id FROM users WHERE id = $1', [userId]);
  if (!userRes.rows.length) return fail(res, 'User not found', 404);

  const reference = genReference('ADEP');
  try {
    await withTransaction(async (client) => {
      await client.query(
        `INSERT INTO transactions (user_id, type, amount, status, reference, method, meta, processed_by)
         VALUES ($1,'deposit',$2,'completed',$3,$4,$5,$6)`,
        [userId, amt, reference, method || 'admin_manual', JSON.stringify({ note: note || 'Manual admin deposit' }), req.user.id]
      );
      await client.query(
        `UPDATE wallets SET balance = balance + $1, total_deposited = total_deposited + $1, updated_at = now() WHERE user_id = $2`,
        [amt, userId]
      );

      // First-deposit referral bonus, same as the self-serve deposit flow
      const refRes = await client.query(`SELECT * FROM referrals WHERE referred_id = $1 AND status = 'pending'`, [userId]);
      if (refRes.rows.length) {
        const ref = refRes.rows[0];
        const bonus = (amt * Number(ref.commission_pct)) / 100;
        await client.query(
          `UPDATE wallets SET balance = balance + $1, total_referral_earned = total_referral_earned + $1, updated_at = now() WHERE user_id = $2`,
          [bonus, ref.referrer_id]
        );
        await client.query(
          `INSERT INTO transactions (user_id, type, amount, status, reference, method) VALUES ($1,'referral_bonus',$2,'completed',$3,'wallet')`,
          [ref.referrer_id, bonus, genReference('REF')]
        );
        await client.query(`UPDATE referrals SET status = 'paid', bonus_paid = $1 WHERE id = $2`, [bonus, ref.id]);
      }
    });
  } catch (err) {
    console.error(err);
    return fail(res, 'Manual deposit failed', 500);
  }

  await logAction(req.user.id, 'admin_deposit_for_user', 'user', userId, { amount: amt, note, reference });
  mail.notifyUser(
    userId,
    `Deposit credited — ${mail.fmtNaira(amt)}`,
    `Hi,\n\nA deposit of ${mail.fmtNaira(amt)} has been credited to your wallet by the admin team.\nReference: ${reference}${note ? `\nNote: ${note}` : ''}`
  );
  return ok(res, { reference }, 'Deposit credited to user', 201);
};

// Manually process a withdrawal/payout for a user (e.g. support paid them
// directly by bank transfer outside the app). Debits the wallet and records
// the transaction as already paid — there is nothing left pending to review.
exports.adminWithdrawForUser = async (req, res) => {
  const userId = req.params.id;
  const { amount, bankName, accountNumber, accountName, note } = req.body;
  const amt = Number(amount);
  if (!(amt > 0)) return fail(res, 'A positive amount is required', 422);

  const walletRes = await query('SELECT * FROM wallets WHERE user_id = $1', [userId]);
  if (!walletRes.rows.length) return fail(res, 'User not found', 404);
  if (Number(walletRes.rows[0].balance) < amt) return fail(res, 'Insufficient balance for this withdrawal', 422);

  const reference = genReference('AWD');
  try {
    await withTransaction(async (client) => {
      await client.query('UPDATE wallets SET balance = balance - $1, total_withdrawn = total_withdrawn + $1, updated_at = now() WHERE user_id = $2', [amt, userId]);
      const txn = await client.query(
        `INSERT INTO transactions (user_id, type, amount, status, reference, method, meta, processed_by)
         VALUES ($1,'withdrawal',$2,'completed',$3,'admin_manual',$4,$5) RETURNING id`,
        [userId, amt, reference, JSON.stringify({ note: note || 'Manual admin withdrawal' }), req.user.id]
      );
      await client.query(
        `INSERT INTO withdrawals (user_id, transaction_id, amount, bank_name, account_number, account_name, status, reviewed_by, reviewed_at, admin_note)
         VALUES ($1,$2,$3,$4,$5,$6,'paid',$7, now(), $8)`,
        [userId, txn.rows[0].id, amt, bankName || '—', accountNumber || '—', accountName || '—', req.user.id, note || null]
      );
    });
  } catch (err) {
    console.error(err);
    return fail(res, 'Manual withdrawal failed', 500);
  }

  await logAction(req.user.id, 'admin_withdraw_for_user', 'user', userId, { amount: amt, note, reference });
  mail.notifyUser(
    userId,
    `Withdrawal processed — ${mail.fmtNaira(amt)}`,
    `Hi,\n\nA withdrawal of ${mail.fmtNaira(amt)} has been processed from your wallet by the admin team.\nReference: ${reference}${note ? `\nNote: ${note}` : ''}`
  );
  return ok(res, { reference }, 'Withdrawal processed for user', 201);
};
