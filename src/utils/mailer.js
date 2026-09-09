// Built-in webmail service — Beatcash's own mail system.
// Every message is a row in `mail_messages`, delivered instantly to
// the recipient's mailbox (Admin → Mailbox for staff, Dashboard → Messages
// for users). If RESEND_API_KEY is configured, the same message is also
// emailed to the recipient's real inbox via Resend (best-effort: any failure
// is logged and swallowed so mail can never break a request).

const { query } = require('../config/db');

const SYSTEM_SENDER = 'Beatcash NG';

function fmtNaira(n) {
  return '₦' + Number(n || 0).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// Optional Resend delivery: "Name <noreply@domain>" $ EMAIL_FROM or default.
async function sendResendEmail({ to, subject, text }) {
  const key = process.env.RESEND_API_KEY;
  if (!key || !to) return false;
  const from = process.env.EMAIL_FROM || `Beatcash NG <no-reply@beatcashng.com>`;
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to, subject: String(subject).slice(0, 200), text }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      console.warn(`[mail] Resend ${res.status} for "${subject}":`, detail.slice(0, 300));
    } else {
      console.log(`[mail] Resend sent "${subject}" to ${to}`);
    }
    return res.ok;
  } catch (err) {
    console.warn('[mail] Resend send failed:', err.message);
    return false;
  }
}

async function deliver({ senderId = null, senderName = SYSTEM_SENDER, senderEmail = null, recipientId, subject, body, category = 'message' }) {
  const { rows } = await query(
    `INSERT INTO mail_messages (sender_id, sender_name, sender_email, recipient_id, subject, body, category)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [senderId, senderName, senderEmail, recipientId, String(subject).slice(0, 200), body, category]
  );
  if (process.env.RESEND_API_KEY) {
    const recipient = await query(`SELECT email FROM users WHERE id = $1`, [recipientId]);
    if (recipient.rows.length) {
      await sendResendEmail({ to: recipient.rows[0].email, subject, text: `${body}\n\n— ${senderName || SYSTEM_SENDER}` });
    }
  }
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

module.exports = { fmtNaira, deliver, sendResendEmail, notifyUser, notifyAdmins, sendUserMail, forwardContactMessage, SYSTEM_SENDER };
