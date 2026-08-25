const { query } = require('../config/db');

const DEFAULT_SMTP_SETTINGS = {
  host: '',
  port: 587,
  secure: false, // true = TLS on connect (port 465), false = STARTTLS (port 587) or plain
  username: '',
  password: '',
  fromName: 'Beatcash NG',
  fromEmail: '',
};

// SMTP credentials are admin-configurable (Admin → Settings → Email), stored
// as JSONB in the generic `settings` table under key 'smtp_settings'. This
// mirrors the payment_methods / crypto_wallets pattern used elsewhere.
async function getSmtpSettings() {
  const { rows } = await query(`SELECT value FROM settings WHERE key = 'smtp_settings'`);
  if (!rows.length) return { ...DEFAULT_SMTP_SETTINGS };
  return { ...DEFAULT_SMTP_SETTINGS, ...rows[0].value };
}

// Never return the raw password to the frontend — the settings GET endpoint
// should call this, not getSmtpSettings(), when preparing a response for the
// admin UI. The Save form re-submits a fresh password each time, so the UI
// never needs to display the stored one.
async function getSmtpSettingsForDisplay() {
  const s = await getSmtpSettings();
  return { ...s, password: s.password ? '••••••••' : '', hasPassword: !!s.password };
}

function isConfigured(settings) {
  return !!(settings.host && settings.fromEmail);
}

// Lazy-require nodemailer so this file can be `require()`d (and the app can
// boot) even before `npm install` has pulled it in — the error only surfaces
// when an email actually needs to send, not at server startup.
function loadNodemailer() {
  try {
    return require('nodemailer');
  } catch (e) {
    throw new Error('nodemailer is not installed — run `npm install` to enable email sending.');
  }
}

async function sendMail({ to, subject, html, text }) {
  const settings = await getSmtpSettings();
  if (!isConfigured(settings)) {
    throw new Error('SMTP is not configured yet. Set it up in Admin → Settings → Email.');
  }
  const nodemailer = loadNodemailer();
  const transporter = nodemailer.createTransport({
    host: settings.host,
    port: Number(settings.port) || 587,
    secure: !!settings.secure,
    auth: settings.username ? { user: settings.username, pass: settings.password } : undefined,
  });
  const info = await transporter.sendMail({
    from: `"${settings.fromName || 'Beatcash NG'}" <${settings.fromEmail}>`,
    to,
    subject,
    html,
    text: text || undefined,
  });
  return info;
}

// Best-effort helper for call sites (e.g. registration) that should never
// fail the parent request just because email isn't configured or the SMTP
// server rejected the send. Logs and swallows the error.
async function sendMailBestEffort(opts) {
  try {
    await sendMail(opts);
    return true;
  } catch (err) {
    console.warn('[mailer] send skipped/failed:', err.message);
    return false;
  }
}

module.exports = {
  DEFAULT_SMTP_SETTINGS,
  getSmtpSettings,
  getSmtpSettingsForDisplay,
  isConfigured,
  sendMail,
  sendMailBestEffort,
};
