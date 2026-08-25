const router = require('express').Router();
const { requireAuth, requireAdmin } = require('../middleware/auth');

const adminCtrl = require('../controllers/adminController');
const planCtrl = require('../controllers/planController');
const songCtrl = require('../controllers/songController');
const invCtrl = require('../controllers/investmentController');
const mailCtrl = require('../controllers/mailController');
const { query } = require('../config/db');
const { ok } = require('../utils/helpers');

router.use(requireAuth, requireAdmin);

router.get('/dashboard', adminCtrl.dashboard);

// Users
router.get('/users', adminCtrl.listUsers);
router.get('/users/:id', adminCtrl.getUser);
router.patch('/users/:id/status', adminCtrl.updateUserStatus);
router.post('/users/:id/wallet-adjust', adminCtrl.adjustWallet);

// Act-on-behalf-of-user: every user-side action, performable manually by admin
router.post('/users/:id/deposit', adminCtrl.adminDepositForUser);
router.post('/users/:id/withdraw', adminCtrl.adminWithdrawForUser);
router.post('/users/:id/invest', invCtrl.adminInvestForUser);
router.post('/users/:id/listen', songCtrl.adminLogListenForUser);
router.get('/users/:id/tasks', songCtrl.adminUserTaskStatus);
router.get('/users/:id/investments', async (req, res) => {
  const { rows } = await query(
    `SELECT i.*, p.name AS plan_name FROM investments i JOIN plans p ON p.id = i.plan_id
     WHERE i.user_id = $1 ORDER BY i.created_at DESC`,
    [req.params.id]
  );
  return ok(res, rows);
});

// Deposits
router.get('/deposits', adminCtrl.listDeposits);
router.post('/deposits/:id/review', adminCtrl.reviewDeposit);

// Withdrawals
router.get('/withdrawals', adminCtrl.listWithdrawals);
router.post('/withdrawals/:id/review', adminCtrl.reviewWithdrawal);

// Investments (read-only overview)
router.get('/investments', invCtrl.adminAllInvestments);

// ROI engine
router.post('/roi/run', adminCtrl.triggerRoi);

// Plans CRUD
router.get('/plans', planCtrl.adminListPlans);
router.post('/plans', planCtrl.adminCreatePlan);
router.patch('/plans/:id', planCtrl.adminUpdatePlan);
router.delete('/plans/:id', planCtrl.adminDeletePlan);

// Songs CRUD
router.get('/songs', songCtrl.adminListSongs);
router.post('/songs', songCtrl.adminCreateSong);
router.patch('/songs/:id', songCtrl.adminUpdateSong);
router.delete('/songs/:id', songCtrl.adminDeleteSong);

// Mailbox (built-in webmail)
router.get('/mail', mailCtrl.adminInbox);
router.get('/mail/unread-count', mailCtrl.adminUnreadCount);
router.get('/mail/:id', mailCtrl.adminReadMessage);
router.post('/mail', mailCtrl.adminSend);

// Settings
router.get('/settings', adminCtrl.getSettings);
router.put('/settings/:key', adminCtrl.updateSetting);

// Audit log
router.get('/audit-logs', adminCtrl.auditLogs);

module.exports = router;
