const { query } = require('../config/db');
const { ok, fail } = require('../utils/helpers');
const mail = require('../utils/mailer');

// ── SHARED ───────────────────────────────────────────────────────────
async function unreadCount(req, res) {
  const { rows } = await query(
    'SELECT COUNT(*)::int AS count FROM mail_messages WHERE recipient_id = $1 AND is_read = false',
    [req.user.id]
  );
  return ok(res, { unread: rows[0].count });
}

async function readMessage(req, res) {
  const { rows } = await query(
    `UPDATE mail_messages SET is_read = true
     WHERE id = $1 AND recipient_id = $2
     RETURNING id, sender_id, sender_name, sender_email, recipient_id, subject, body, category, is_read, created_at`,
    [req.params.id, req.user.id]
  );
  if (!rows.length) return fail(res, 'Message not found', 404);
  return ok(res, rows[0]);
}

// ── USER ─────────────────────────────────────────────────────────────
exports.inbox = async (req, res) => {
  const { rows } = await query(
    `SELECT id, sender_id, sender_name, subject, category, is_read, created_at,
            LEFT(body, 120) AS preview
     FROM mail_messages WHERE recipient_id = $1 ORDER BY created_at DESC LIMIT 200`,
    [req.user.id]
  );
  return ok(res, rows);
};

exports.unreadCount = unreadCount;
exports.readMessage = readMessage;

// User → support: lands in every admin's mailbox.
exports.sendToSupport = async (req, res) => {
  const { subject, body } = req.body;
  if (!subject || !body || !body.trim()) return fail(res, 'Subject and message are required', 422);
  const delivered = await mail.notifyAdmins(subject.trim(), body.trim(), {
    category: 'message',
    senderId: req.user.id,
    senderName: req.user.full_name,
    senderEmail: req.user.email,
  });
  if (!delivered) return fail(res, 'No admin mailbox is available right now — please try again later', 503);
  return ok(res, null, 'Message sent to support', 201);
};

// ── ADMIN ────────────────────────────────────────────────────────────
exports.adminInbox = async (req, res) => {
  const box = req.query.box === 'sent' ? 'sent' : 'inbox';
  const clause = box === 'sent' ? 'm.sender_id = $1' : 'm.recipient_id = $1';
  const { rows } = await query(
    `SELECT m.id, m.sender_id, m.sender_name, m.sender_email, m.recipient_id, m.subject,
            m.category, m.is_read, m.created_at, LEFT(m.body, 120) AS preview,
            ru.full_name AS recipient_name, ru.email AS recipient_email
     FROM mail_messages m
     LEFT JOIN users ru ON ru.id = m.recipient_id
     WHERE ${clause} ORDER BY m.created_at DESC LIMIT 300`,
    [req.user.id]
  );
  return ok(res, rows);
};

exports.adminUnreadCount = unreadCount;
exports.adminReadMessage = readMessage;

// Admin → any registered user. Also used for replies.
exports.adminSend = async (req, res) => {
  const { userId, subject, body } = req.body;
  if (!userId || !subject || !body || !body.trim()) {
    return fail(res, 'Recipient, subject and message are required', 422);
  }
  const { rows } = await query(
    `SELECT id, status FROM users WHERE id = $1 AND role = 'user'`,
    [userId]
  );
  if (!rows.length) return fail(res, 'Recipient user not found', 404);

  await mail.sendUserMail({
    senderId: req.user.id,
    senderName: req.user.full_name || 'Beatcash Admin',
    recipientId: userId,
    subject: subject.trim(),
    body: body.trim(),
  });

  await query(
    `INSERT INTO audit_logs (admin_id, action, target_type, target_id, meta) VALUES ($1,$2,$3,$4,$5)`,
    [req.user.id, 'send_mail', 'user', userId, JSON.stringify({ subject: subject.trim().slice(0, 120) })]
  );
  return ok(res, null, 'Message sent', 201);
};
