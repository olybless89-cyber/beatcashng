/* Beatcash — shared API client */
const API_BASE = '/api';

// Escape user-supplied text before injecting it into innerHTML.
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const Auth = {
  getToken: () => localStorage.getItem('bc_token'),
  setToken: (t) => localStorage.setItem('bc_token', t),
  clear: () => { localStorage.removeItem('bc_token'); localStorage.removeItem('bc_user'); },
  getUser: () => JSON.parse(localStorage.getItem('bc_user') || 'null'),
  setUser: (u) => localStorage.setItem('bc_user', JSON.stringify(u)),
  isLoggedIn: () => !!localStorage.getItem('bc_token'),
  isAdmin: () => (Auth.getUser() || {}).role === 'admin',
};

async function api(path, { method = 'GET', body, isForm = false } = {}) {
  const headers = {};
  const token = Auth.getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload = body;
  if (body && !isForm) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${API_BASE}${path}`, { method, headers, body: payload });
  let json;
  try { json = await res.json(); } catch (e) { json = { success: false, message: 'Invalid server response' }; }
  if (res.status === 401 && path !== '/auth/login') {
    Auth.clear();
  }
  if (!json.success) {
    const err = new Error(json.message || 'Request failed');
    err.status = res.status;
    err.errors = json.errors;
    throw err;
  }
  return json.data;
}

function fmtNaira(n) {
  const num = Number(n || 0);
  return '₦' + num.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtDate(d) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' });
}

function toast(msg, type = 'info') {
  const box = document.getElementById('sv-toast');
  if (!box) { console.log(`[toast:${type}]`, msg); return; }
  const el = document.createElement('div');
  el.className = `toast-item ${type}`;
  el.textContent = msg;
  box.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 300); }, 4000);
}

function requireLogin() {
  if (!Auth.isLoggedIn()) { window.location.href = '/login.html'; return false; }
  return true;
}

function requireAdminLogin() {
  if (!Auth.isLoggedIn() || !Auth.isAdmin()) { window.location.href = '/login.html'; return false; }
  return true;
}

function logout() { Auth.clear(); window.location.href = '/login.html'; }

// Weekly profit range for a plan, in whole naira, e.g. "₦200 – ₦2,000 profit per week"
function planProfitText(p) {
  const pct = Number(p.weekly_roi_pct) / 100;
  const whole = (n) => '₦' + n.toLocaleString('en-NG', { maximumFractionDigits: 0 });
  const lo = Math.floor(Number(p.min_amount) * pct);
  if (!p.max_amount) return `${whole(lo)}+ profit per week`;
  const hi = Math.round(Number(p.max_amount) * pct);
  return `${whole(lo)} – ${whole(hi)} profit per week`;
}
