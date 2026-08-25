const router = require('express').Router();
const { requireAuth } = require('../middleware/auth');
const upload = require('../middleware/upload');

const planCtrl = require('../controllers/planController');
const invCtrl = require('../controllers/investmentController');
const walletCtrl = require('../controllers/walletController');
const songCtrl = require('../controllers/songController');
const refCtrl = require('../controllers/referralController');
const mailCtrl = require('../controllers/mailController');

router.use(requireAuth);

// Plans
router.get('/plans', planCtrl.listPlans);

// Investments
router.post('/investments', invCtrl.invest);
router.get('/investments', invCtrl.myInvestments);

// Wallet & payments
router.get('/wallet', walletCtrl.myWallet);
router.get('/transactions', walletCtrl.myTransactions);
router.get('/payment-methods', walletCtrl.getPaymentMethods);
router.post('/wallet/deposit/card/initiate', walletCtrl.initiateCardDeposit);
router.post('/wallet/deposit/card/confirm', walletCtrl.confirmCardDeposit);
router.post('/wallet/deposit/manual', upload.single('proof'), walletCtrl.submitManualDeposit);
router.post('/wallet/deposit/crypto', walletCtrl.submitCryptoDeposit);
router.post('/wallet/withdraw', walletCtrl.requestWithdrawal);

// Music tasks
router.get('/songs', songCtrl.listSongs);
router.post('/songs/listen', songCtrl.logListen);

// Referrals
router.get('/referrals', refCtrl.myReferrals);

// Mail (built-in webmail)
router.get('/mail', mailCtrl.inbox);
router.get('/mail/unread-count', mailCtrl.unreadCount);
router.get('/mail/:id', mailCtrl.readMessage);
router.post('/mail', mailCtrl.sendToSupport);

module.exports = router;
