const jwt = require('jsonwebtoken');
const { fail } = require('../utils/helpers');
const { query } = require('../config/db');

async function requireAuth(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) return fail(res, 'Authentication required', 401);

    const payload = jwt.verify(token, process.env.JWT_SECRET);
    const { rows } = await query(
      'SELECT id, full_name, email, role, status FROM users WHERE id = $1',
      [payload.sub]
    );
    if (!rows.length) return fail(res, 'User not found', 401);
    const user = rows[0];
    if (user.status !== 'active') return fail(res, `Account is ${user.status}`, 403);

    req.user = user;
    next();
  } catch (err) {
    return fail(res, 'Invalid or expired token', 401);
  }
}

function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return fail(res, 'Admin access required', 403);
  }
  next();
}

module.exports = { requireAuth, requireAdmin };
