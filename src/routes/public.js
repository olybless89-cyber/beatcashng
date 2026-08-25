const router = require('express').Router();
const planCtrl = require('../controllers/planController');
const { query } = require('../config/db');
const { ok } = require('../utils/helpers');

// Public, unauthenticated endpoints used by the marketing landing page.
router.get('/plans', planCtrl.listPlans);

// Aggregate, non-sensitive platform stats for the landing page.
router.get('/stats', async (req, res) => {
  const [investors, roi] = await Promise.all([
    query(`SELECT COUNT(DISTINCT user_id)::int AS count FROM investments WHERE status = 'active'`),
    query(`SELECT COALESCE(SUM(amount),0) AS total FROM transactions WHERE type = 'roi' AND status = 'completed'`),
  ]);
  return ok(res, { activeInvestors: investors.rows[0].count, roiPaidOut: roi.rows[0].total });
});

module.exports = router;
