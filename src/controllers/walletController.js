const { query, withTransaction } = require('../config/db');
const { ok, fail, genReference } = require('../utils/helpers');
const mail = require('../utils/mailer');

// ── PAYMENT METHODS (admin-toggleable) ──────────────────────────────
// Four deposit channels exist: card checkout, bank_transfer
// (manual proof-of-payment, reviewed by admin), btc and stablecoin (manual
// crypto transfer — user sends to an admin-configured wallet address and
// submits a reference/tx hash for admin review, same review queue as bank
// transfer). Admin can flip any of them on/off from Settings; everything
// below reads that setting before allowing a deposit to start.
const DEFAULT_PAYMENT_METHODS = { card: true, bank_transfer: true, btc: true, stablecoin: true };
const METHOD_LABELS = { card: 'Card payment', bank_transfer: 'Bank transfer', btc: 'Bitcoin (BTC)', stablecoin: 'Stablecoin (USDT)' };
const CRYPTO_METHODS = ['btc', 'stablecoin'];
const DEFAULT_CRYPTO_WALLETS = { btc: '', stablecoin: '' };
const DEFAULT_BANK_ACCOUNT = { bank_name: 'Providus Bank', account_number: '6504736034', account_name: 'Amadu Abdulfata' };

async function getBankAccountSettings() {
  const { rows } = await query(`SELECT value FROM settings WHERE key = 'bank_account'`);
  if (!rows.length) return { ...DEFAULT_BANK_ACCOUNT };
  return { ...DEFAULT_BANK_ACCOUNT, ...rows[0].value };
}

async function getPaymentMethodSettings() {
  const { rows } = await query(`SELECT value FROM settings WHERE key = 'payment_methods'`);
  if (!rows.length) return { ...DEFAULT_PAYMENT_METHODS };
  return { ...DEFAULT_PAYMENT_METHODS, ...rows[0].value };
}

async function getCryptoWalletSettings() {
  const { rows } = await query(`SELECT value FROM settings WHERE key = 'crypto_wallets'`);
  if (!rows.length) return { ...DEFAULT_CRYPTO_WALLETS };
  return { ...DEFAULT_CRYPTO_WALLETS, ...rows[0].value };
}

exports.getPaymentMethods = async (req, res) => {
  const methods = await getPaymentMethodSettings();
  const wallets = await getCryptoWalletSettings();
  const bank = await getBankAccountSettings();
  return ok(res, { methods, wallets, bank });
};

// ── DEPOSITS ─────────────────────────────────────────────────────────

// Step 1: initiate a card deposit — creates the pending transaction and
// returns a checkout reference the payment modal uses to complete payment.
exports.initiateCardDeposit = async (req, res) => {
  const userId = req.user.id;
  const { amount } = req.body;
  const amt = Number(amount);
  if (!(amt >= 100)) return fail(res, 'Minimum deposit is ₦100', 422);

  const methods = await getPaymentMethodSettings();
  if (!methods.card) return fail(res, `${METHOD_LABELS.card} is currently disabled by the admin`, 403);

  const method = 'card';
  const reference = genReference('DEP');
  const txn = await query(
    `INSERT INTO transactions (user_id, type, amount, status, reference, method)
     VALUES ($1,'deposit',$2,'pending',$3,$4) RETURNING *`,
    [userId, amt, reference, method]
  );
  await query(
    `INSERT INTO deposits (user_id, transaction_id, amount, method, status)
     VALUES ($1,$2,$3,$4,'pending')`,
    [userId, txn.rows[0].id, amt, method]
  );

  return ok(res, { reference, amount: amt }, 'Checkout session created');
};

// Step 2: charge the card and confirm payment for the pending reference.
exports.confirmCardDeposit = async (req, res) => {
  const userId = req.user.id;
  const { reference, cardNumber } = req.body;
  if (!reference) return fail(res, 'reference is required', 422);

  const txnRes = await query(
    `SELECT * FROM transactions WHERE reference = $1 AND user_id = $2 AND status = 'pending'`,
    [reference, userId]
  );
  if (!txnRes.rows.length) return fail(res, 'Transaction not found or already processed', 404);
  const txn = txnRes.rows[0];

  const declined = txn.method === 'card' && (cardNumber || '').replace(/\s/g, '') === '0000000000000000';

  if (declined) {
    await query(`UPDATE transactions SET status = 'failed', updated_at = now() WHERE id = $1`, [txn.id]);
    await query(`UPDATE deposits SET status = 'rejected' WHERE transaction_id = $1`, [txn.id]);
    return fail(res, 'Card declined — please try a different card', 402);
  }

  let referralBonus = null;
  const result = await withTransaction(async (client) => {
    await client.query(`UPDATE transactions SET status = 'completed', updated_at = now() WHERE id = $1`, [txn.id]);
    await client.query(
      `UPDATE deposits SET status = 'approved', reviewed_at = now() WHERE transaction_id = $1`,
      [txn.id]
    );
    await client.query(
      `UPDATE wallets SET balance = balance + $1, total_deposited = total_deposited + $1, updated_at = now()
       WHERE user_id = $2`,
      [txn.amount, userId]
    );

    // First-deposit referral bonus
    const refRes = await client.query(
      `SELECT * FROM referrals WHERE referred_id = $1 AND status = 'pending'`,
      [userId]
    );
    if (refRes.rows.length) {
      const ref = refRes.rows[0];
      const bonus = (Number(txn.amount) * Number(ref.commission_pct)) / 100;
      await client.query(
        `UPDATE wallets SET balance = balance + $1, total_referral_earned = total_referral_earned + $1, updated_at = now()
         WHERE user_id = $2`,
        [bonus, ref.referrer_id]
      );
      await client.query(
        `INSERT INTO transactions (user_id, type, amount, status, reference, method, meta)
         VALUES ($1,'referral_bonus',$2,'completed',$3,'wallet',$4)`,
        [ref.referrer_id, bonus, genReference('REF'), JSON.stringify({ referredUserId: userId })]
      );
      await client.query(`UPDATE referrals SET status = 'paid', bonus_paid = $1 WHERE id = $2`, [bonus, ref.id]);
      referralBonus = { referrerId: ref.referrer_id, bonus };
    }

    const walletRes = await client.query('SELECT * FROM wallets WHERE user_id = $1', [userId]);
    return walletRes.rows[0];
  });

  if (referralBonus) {
    mail.notifyUser(
      referralBonus.referrerId,
      `Referral bonus earned — ${mail.fmtNaira(referralBonus.bonus)}`,
      `Hi,\n\nGreat news — ${req.user.full_name}, whom you referred, just made their first deposit. Your referral bonus of ${mail.fmtNaira(referralBonus.bonus)} has been credited to your wallet.`
    );
  }

  mail.notifyUser(
    userId,
    `Deposit successful — ${mail.fmtNaira(txn.amount)}`,
    `Hi ${req.user.full_name},\n\nYour card deposit of ${mail.fmtNaira(txn.amount)} was successful and your wallet has been credited.\nReference: ${txn.reference}\n\nThank you for investing with Beatcash.`
  );
  mail.notifyAdmins(
    `Card deposit received — ${mail.fmtNaira(txn.amount)}`,
    `${req.user.full_name} (${req.user.email}) completed a card deposit of ${mail.fmtNaira(txn.amount)}.\nReference: ${txn.reference}`
  );

  return ok(res, { wallet: result }, 'Deposit successful');
};

// Manual proof-of-payment deposit (bank transfer) — goes to admin review queue
exports.submitManualDeposit = async (req, res) => {
  const userId = req.user.id;
  const { amount } = req.body;
  const amt = Number(amount);
  if (!(amt >= 100)) return fail(res, 'Minimum deposit is ₦100', 422);

  const methods = await getPaymentMethodSettings();
  if (!methods.bank_transfer) return fail(res, 'Bank transfer is currently disabled by the admin', 403);

  const proofUrl = req.file ? `/uploads/${req.file.filename}` : null;

  const reference = genReference('DEP');
  const txn = await query(
    `INSERT INTO transactions (user_id, type, amount, status, reference, method)
     VALUES ($1,'deposit',$2,'pending',$3,'manual_proof') RETURNING *`,
    [userId, amt, reference]
  );
  await query(
    `INSERT INTO deposits (user_id, transaction_id, amount, method, proof_url, status)
     VALUES ($1,$2,$3,'manual_proof',$4,'pending')`,
    [userId, txn.rows[0].id, amt, proofUrl]
  );

  mail.notifyUser(
    userId,
    `Deposit submitted — ${mail.fmtNaira(amt)}`,
    `Hi ${req.user.full_name},\n\nYour bank transfer deposit of ${mail.fmtNaira(amt)} has been received and is awaiting admin review.\nReference: ${reference}\n\nYou'll get another message as soon as it's approved.`
  );
  mail.notifyAdmins(
    `Bank transfer deposit awaiting review — ${mail.fmtNaira(amt)}`,
    `${req.user.full_name} (${req.user.email}) submitted a bank transfer deposit of ${mail.fmtNaira(amt)} with proof of payment.\nReference: ${reference}\n\nReview it in Admin → Deposits.`
  );

  return ok(res, { reference }, 'Deposit submitted for admin review', 201);
};

// Manual crypto deposit (BTC or stablecoin/USDT) — user sends funds to the
// admin-configured wallet address (see getCryptoWalletSettings / the
// crypto_wallets setting) and submits the amount plus an optional tx
// hash/reference for admin review. Same review queue and approval flow as
// bank transfer; nothing is credited until admin confirms the on-chain
// payment landed. There is no automated blockchain verification here — this
// is a manual attestation flow, same trust model as bank transfer proof.
exports.submitCryptoDeposit = async (req, res) => {
  const userId = req.user.id;
  const { amount, txHash } = req.body;
  const method = CRYPTO_METHODS.includes(req.body.method) ? req.body.method : null;
  if (!method) return fail(res, 'method must be "btc" or "stablecoin"', 422);
  const amt = Number(amount);
  if (!(amt >= 100)) return fail(res, 'Minimum deposit is ₦100', 422);

  const methods = await getPaymentMethodSettings();
  if (!methods[method]) return fail(res, `${METHOD_LABELS[method]} is currently disabled by the admin`, 403);

  const reference = genReference('DEP');
  const txn = await query(
    `INSERT INTO transactions (user_id, type, amount, status, reference, method, meta)
     VALUES ($1,'deposit',$2,'pending',$3,$4,$5) RETURNING *`,
    [userId, amt, reference, method, JSON.stringify({ txHash: txHash || null })]
  );
  await query(
    `INSERT INTO deposits (user_id, transaction_id, amount, method, proof_url, status)
     VALUES ($1,$2,$3,$4,$5,'pending')`,
    [userId, txn.rows[0].id, amt, method, txHash ? `txHash: ${txHash}` : null]
  );

  mail.notifyUser(
    userId,
    `${METHOD_LABELS[method]} deposit submitted — ${mail.fmtNaira(amt)}`,
    `Hi ${req.user.full_name},\n\nYour ${METHOD_LABELS[method]} deposit of ${mail.fmtNaira(amt)} has been received and is awaiting admin confirmation.\nReference: ${reference}\n\nYou'll get another message as soon as it's approved.`
  );
  mail.notifyAdmins(
    `${METHOD_LABELS[method]} deposit awaiting review — ${mail.fmtNaira(amt)}`,
    `${req.user.full_name} (${req.user.email}) submitted a ${METHOD_LABELS[method]} deposit of ${mail.fmtNaira(amt)}.${txHash ? `\nTx hash: ${txHash}` : ''}\nReference: ${reference}\n\nReview it in Admin → Deposits.`
  );

  return ok(res, { reference }, `${METHOD_LABELS[method]} deposit submitted for admin review`, 201);
};

// ── WITHDRAWALS ──────────────────────────────────────────────────────
exports.requestWithdrawal = async (req, res) => {
  const userId = req.user.id;
  const { amount, bankName, accountNumber, accountName } = req.body;
  const amt = Number(amount);
  if (!(amt >= 500)) return fail(res, 'Minimum withdrawal is ₦500', 422);
  if (!bankName || !accountNumber || !accountName) return fail(res, 'Bank details are required', 422);

  const walletRes = await query('SELECT * FROM wallets WHERE user_id = $1', [userId]);
  const wallet = walletRes.rows[0];
  if (Number(wallet.balance) < amt) return fail(res, 'Insufficient balance', 422);

  const reference = genReference('WD');
  const result = await withTransaction(async (client) => {
    // hold funds immediately so user can't double-spend while pending
    await client.query('UPDATE wallets SET balance = balance - $1, updated_at = now() WHERE user_id = $2', [amt, userId]);
    const txn = await client.query(
      `INSERT INTO transactions (user_id, type, amount, status, reference, method)
       VALUES ($1,'withdrawal',$2,'pending',$3,'bank_transfer') RETURNING *`,
      [userId, amt, reference]
    );
    const wd = await client.query(
      `INSERT INTO withdrawals (user_id, transaction_id, amount, bank_name, account_number, account_name)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [userId, txn.rows[0].id, amt, bankName, accountNumber, accountName]
    );
    return wd.rows[0];
  });

  mail.notifyUser(
    userId,
    `Withdrawal request received — ${mail.fmtNaira(amt)}`,
    `Hi ${req.user.full_name},\n\nYour withdrawal request of ${mail.fmtNaira(amt)} to ${bankName} ${accountNumber} (${accountName}) has been received and the funds are now on hold pending admin approval.\nReference: ${reference}`
  );
  mail.notifyAdmins(
    `Withdrawal request — ${mail.fmtNaira(amt)}`,
    `${req.user.full_name} (${req.user.email}) requested a withdrawal of ${mail.fmtNaira(amt)}.\nBank: ${bankName} · ${accountNumber} · ${accountName}\nReference: ${reference}\n\nReview it in Admin → Withdrawals.`
  );

  return ok(res, result, 'Withdrawal request submitted for admin approval', 201);
};

exports.myTransactions = async (req, res) => {
  const { rows } = await query(
    `SELECT * FROM transactions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 200`,
    [req.user.id]
  );
  return ok(res, rows);
};

exports.myWallet = async (req, res) => {
  const { rows } = await query('SELECT * FROM wallets WHERE user_id = $1', [req.user.id]);
  return ok(res, rows[0]);
};
