const router = require('express').Router();
const planCtrl = require('../controllers/planController');
const { query } = require('../config/db');
const { ok, fail } = require('../utils/helpers');
const mail = require('../utils/mailer');

// Public, unauthenticated endpoints used by the marketing landing page.
router.get('/plans', planCtrl.listPlans);

// Landing-page contact form → straight into the admin mailbox (built-in
// webmail, no external email provider involved).
router.post('/contact', async (req, res) => {
  const { name, email, subject, message } = req.body;
  if (!name || !email || !message || !message.trim()) {
    return fail(res, 'Name, email and message are required', 422);
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail(res, 'Please provide a valid email address', 422);
  const delivered = await mail.forwardContactMessage({
    name: String(name).trim().slice(0, 120),
    email: String(email).trim().slice(0, 160),
    subject: subject ? String(subject).trim().slice(0, 200) : null,
    message: String(message).trim(),
  });
  if (!delivered) return fail(res, 'Message could not be delivered right now — please try again later', 503);
  return ok(res, null, 'Message sent — we will get back to you shortly', 201);
});

// Aggregate, non-sensitive platform stats for the landing page.
router.get('/stats', async (req, res) => {
  const [investors, roi] = await Promise.all([
    query(`SELECT COUNT(DISTINCT user_id)::int AS count FROM investments WHERE status = 'active'`),
    query(`SELECT COALESCE(SUM(amount),0) AS total FROM transactions WHERE type = 'roi' AND status = 'completed'`),
  ]);
  return ok(res, { activeInvestors: investors.rows[0].count, roiPaidOut: roi.rows[0].total });
});

module.exports = router;
