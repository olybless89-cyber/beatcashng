const { query } = require('../config/db');
const { ok, fail } = require('../utils/helpers');

class AppError extends Error {
  constructor(message, status = 422) {
    super(message);
    this.status = status;
  }
}

// Core logic shared by the user-initiated route and the admin
// "act on behalf of a user" route.
async function logListenFor(userId, songId) {
  if (!songId) throw new AppError('songId is required');

  const songRes = await query('SELECT * FROM songs WHERE id = $1 AND active = true', [songId]);
  if (!songRes.rows.length) throw new AppError('Song not found', 404);

  const { rows } = await query(
    `INSERT INTO listens (user_id, song_id, listen_date) VALUES ($1,$2,CURRENT_DATE)
     ON CONFLICT (user_id, song_id, listen_date) DO NOTHING RETURNING *`,
    [userId, songId]
  );
  return rows[0] || null; // null means already counted today
}

exports.listSongs = async (req, res) => {
  const { rows } = await query('SELECT * FROM songs WHERE active = true ORDER BY created_at ASC');
  const today = await query(
    `SELECT song_id FROM listens WHERE user_id = $1 AND listen_date = CURRENT_DATE`,
    [req.user.id]
  );
  const completedIds = new Set(today.rows.map((r) => r.song_id));
  const withStatus = rows.map((s) => ({ ...s, completedToday: completedIds.has(s.id) }));

  const requiredRes = await query(
    `SELECT COALESCE(MAX(songs_per_day),1) AS required FROM investments WHERE user_id = $1 AND status = 'active'`,
    [req.user.id]
  );
  return ok(res, {
    songs: withStatus,
    completedToday: today.rows.length,
    requiredToday: Number(requiredRes.rows[0].required),
    eligibleToday: today.rows.length >= Number(requiredRes.rows[0].required),
  });
};

exports.logListen = async (req, res) => {
  try {
    const result = await logListenFor(req.user.id, req.body.songId);
    if (!result) return ok(res, null, 'Already counted today');
    return ok(res, result, "Listen counted towards today's task", 201);
  } catch (err) {
    if (err instanceof AppError) return fail(res, err.message, err.status);
    console.error(err);
    return fail(res, 'Failed to log listen', 500);
  }
};

// ── ADMIN: log a listen on behalf of a user ──
exports.adminLogListenForUser = async (req, res) => {
  try {
    const result = await logListenFor(req.params.id, req.body.songId);
    if (!result) return ok(res, null, 'Already counted today for this user');
    return ok(res, result, "Listen logged on behalf of user", 201);
  } catch (err) {
    if (err instanceof AppError) return fail(res, err.message, err.status);
    console.error(err);
    return fail(res, 'Failed to log listen', 500);
  }
};

// ── ADMIN: view a specific user's task status (used by the manage-user panel) ──
exports.adminUserTaskStatus = async (req, res) => {
  const userId = req.params.id;
  const rows = await query('SELECT * FROM songs WHERE active = true ORDER BY created_at ASC');
  const today = await query(
    `SELECT song_id FROM listens WHERE user_id = $1 AND listen_date = CURRENT_DATE`,
    [userId]
  );
  const completedIds = new Set(today.rows.map((r) => r.song_id));
  const withStatus = rows.rows.map((s) => ({ ...s, completedToday: completedIds.has(s.id) }));
  const requiredRes = await query(
    `SELECT COALESCE(MAX(songs_per_day),1) AS required FROM investments WHERE user_id = $1 AND status = 'active'`,
    [userId]
  );
  return ok(res, {
    songs: withStatus,
    completedToday: today.rows.length,
    requiredToday: Number(requiredRes.rows[0].required),
  });
};

// ── ADMIN: catalog CRUD ──
exports.adminListSongs = async (req, res) => {
  const { rows } = await query('SELECT * FROM songs ORDER BY created_at DESC');
  return ok(res, rows);
};

exports.adminCreateSong = async (req, res) => {
  const { title, artist, coverEmoji, audioUrl, durationSecs } = req.body;
  if (!title || !artist) return fail(res, 'title and artist are required', 422);
  const { rows } = await query(
    `INSERT INTO songs (title, artist, cover_emoji, audio_url, duration_secs) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [title, artist, coverEmoji || '🎵', audioUrl || null, durationSecs || 30]
  );
  return ok(res, rows[0], 'Song added', 201);
};

exports.adminUpdateSong = async (req, res) => {
  const { id } = req.params;
  const { title, artist, coverEmoji, audioUrl, durationSecs, active } = req.body;
  const { rows } = await query(
    `UPDATE songs SET
       title = COALESCE($1,title), artist = COALESCE($2,artist),
       cover_emoji = COALESCE($3,cover_emoji), audio_url = COALESCE($4,audio_url),
       duration_secs = COALESCE($5,duration_secs), active = COALESCE($6,active)
     WHERE id = $7 RETURNING *`,
    [title, artist, coverEmoji, audioUrl, durationSecs, active, id]
  );
  if (!rows.length) return fail(res, 'Song not found', 404);
  return ok(res, rows[0], 'Song updated');
};

exports.adminDeleteSong = async (req, res) => {
  await query('UPDATE songs SET active = false WHERE id = $1', [req.params.id]);
  return ok(res, null, 'Song removed');
};

module.exports.logListenFor = logListenFor;
module.exports.AppError = AppError;
