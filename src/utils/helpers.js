const crypto = require('crypto');

function genReferralCode(len = 7) {
  return crypto.randomBytes(8).toString('base64url').replace(/[^A-Za-z0-9]/g, '').slice(0, len).toUpperCase();
}

function genReference(prefix = 'BC') {
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

function money(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function addWeeks(date, weeks) {
  const d = new Date(date);
  d.setDate(d.getDate() + weeks * 7);
  return d;
}

function ok(res, data = {}, message = 'OK', status = 200) {
  return res.status(status).json({ success: true, message, data });
}

function fail(res, message = 'Something went wrong', status = 400, errors = undefined) {
  return res.status(status).json({ success: false, message, errors });
}

module.exports = { genReferralCode, genReference, money, addWeeks, ok, fail };
