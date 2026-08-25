// Built-in webmail service — Beatcash's own mail system.
// No external email provider is used: every message is a row in
// `mail_messages`, delivered instantly to the recipient's mailbox
// (Admin → Mailbox for staff, Dashboard → Messages for users).
// All helpers are best-effort: they log and swallow errors so a mail
// problem can never break the request that triggered it.

const { query } = require('../config/db');

const SYSTEM_SENDER = 'Beatcash NG';

function fmtNaira(n) {
  return '₦' + Number(n || 0).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

async function deliver({ senderId = null, senderName = SYSTEM_SENDER, senderEmail = null, recipientId, subject, body, category = 'message' }) {
  const { rows } = await query(
    `INSERT INTO mail_messages (sender_id, sender_name, sender_email, recipient_id, subject, body, category)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [senderId, senderName, senderEmail, recipientId, String(subject).slice(0, 200), body, category]
  );
  return rows[0];
}

async function getAdminIds() {
  const { rows } = await query(`SELECT id FROM users WHERE role = 'admin' AND status = 'active'`);
  return rows.map((r) => r.id);
}

// System notification to a single user (deposit, withdrawal, ROI, etc.)
async function notifyUser(userId, subject, body) {
  try {
    return await deliver({ recipientId: userId, subject, body, category: 'notification' });
  } catch (err) {
    console.warn('[mail] notifyUser failed:', err.message);
    return null;
  }
}

// Notification to every active admin (new registrations, pending deposits,
// withdrawal requests, contact-form messages, …)
async function notifyAdmins(subject, body, { category = 'notification', senderId = null, senderName = SYSTEM_SENDER, senderEmail = null } = {}) {
  try {
    const adminIds = await getAdminIds();
    for (const id of adminIds) {
      await deliver({ senderId, senderName, senderEmail, recipientId: id, subject, body, category });
    }
    return adminIds.length;
  } catch (err) {
    console.warn('[mail] notifyAdmins failed:', err.message);
    return 0;
  }
}

// Direct message from one user to another (used for admin → user mail).
async function sendUserMail({ senderId, senderName, recipientId, subject, body }) {
  return deliver({ senderId, senderName, recipientId, subject, body, category: 'message' });
}

// Guest contact form on the landing page → admin inbox.
async function forwardContactMessage({ name, email, subject, message }) {
  const body = `From: ${name} <${email}>\n\n${message}`;
  return notifyAdmins(subject || `Contact form message from ${name}`, body, {
    category: 'contact',
    senderName: name,
    senderEmail: email,
  });
}

module.exports = { fmtNaira, deliver, notifyUser, notifyAdmins, sendUserMail, forwardContactMessage, SYSTEM_SENDER };
