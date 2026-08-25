// Weekly ROI Engine
// Runs daily; for each active investment whose next_payout_date has arrived,
// checks the user's task-completion (music listening) eligibility for the
// past 7 days, then credits (or defers) the weekly ROI accordingly.

const { query, withTransaction } = require('../config/db');
const { genReference, addWeeks, money } = require('../utils/helpers');
const mail = require('../utils/mailer');

async function getEligibility(userId, songsPerDay, sinceDate) {
  const requiredDays = 7;
  const { rows } = await query(
    `SELECT listen_date, COUNT(*)::int AS cnt FROM listens
     WHERE user_id = $1 AND listen_date >= $2 AND listen_date < CURRENT_DATE
     GROUP BY listen_date`,
    [userId, sinceDate]
  );
  const satisfiedDays = rows.filter((r) => r.cnt >= songsPerDay).length;
  // Require at least 70% of days in the cycle to have completed the daily task
  return satisfiedDays / requiredDays >= 0.7;
}

async function runWeeklyROI({ dryRun = false } = {}) {
  const due = await query(
    `SELECT i.*, u.full_name, u.email FROM investments i
     JOIN users u ON u.id = i.user_id
     WHERE i.status = 'active' AND i.next_payout_date <= CURRENT_DATE`
  );

  const summary = { processed: 0, paid: 0, deferred: 0, completed: 0, totalPaid: 0 };

  for (const inv of due.rows) {
    summary.processed += 1;
    const cycleStart = new Date(inv.next_payout_date);
    cycleStart.setDate(cycleStart.getDate() - 7);

    const eligible = await getEligibility(inv.user_id, inv.songs_per_day, cycleStart.toISOString().slice(0, 10));

    if (!dryRun) {
      await withTransaction(async (client) => {
        if (eligible) {
          const roiAmount = money((Number(inv.amount) * Number(inv.weekly_roi_pct)) / 100);
          await client.query(
            `UPDATE wallets SET balance = balance + $1, total_roi_earned = total_roi_earned + $1, updated_at = now()
             WHERE user_id = $2`,
            [roiAmount, inv.user_id]
          );
          await client.query(
            `INSERT INTO transactions (user_id, type, amount, status, reference, method, meta)
             VALUES ($1,'roi',$2,'completed',$3,'wallet',$4)`,
            [inv.user_id, roiAmount, genReference('ROI'), JSON.stringify({ investmentId: inv.id, week: inv.weeks_paid + 1 })]
          );
          summary.totalPaid += roiAmount;
          summary.paid += 1;
          mail.notifyUser(
            inv.user_id,
            `Weekly ROI credited — ${mail.fmtNaira(roiAmount)}`,
            `Hi ${inv.full_name},\n\nYour week ${inv.weeks_paid + 1} ROI of ${mail.fmtNaira(roiAmount)} on your ${mail.fmtNaira(inv.amount)} investment has been credited to your wallet.\n\nKeep completing your daily music tasks to stay eligible for the next payout.`
          );
        } else {
          summary.deferred += 1;
          mail.notifyUser(
            inv.user_id,
            'Weekly ROI deferred — daily tasks incomplete',
            `Hi ${inv.full_name},\n\nYour week ${inv.weeks_paid + 1} ROI cycle ended without payout because the daily music task requirement was not met for at least 70% of the cycle.\n\nComplete your daily tasks every day to qualify for the next payout.`
          );
        }

        const weeksPaid = inv.weeks_paid + 1; // cycle counted whether paid or deferred
        const isDone = weeksPaid >= inv.duration_weeks;
        const nextPayout = addWeeks(new Date(inv.next_payout_date), 1);

        await client.query(
          `UPDATE investments SET weeks_paid = $1, next_payout_date = $2, last_payout_at = now(),
             status = $3 WHERE id = $4`,
          [weeksPaid, nextPayout, isDone ? 'completed' : 'active', inv.id]
        );

        if (isDone) {
          summary.completed += 1;
        }
      });
    }
  }

  return summary;
}

module.exports = { runWeeklyROI, getEligibility };
