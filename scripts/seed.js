require('dotenv').config();
const bcrypt = require('bcryptjs');
const { pool, query } = require('../src/config/db');
const { genReferralCode } = require('../src/utils/helpers');

async function seed() {
  console.log('Seeding Beatcash sandbox data...');

  // ── Admin user ──
  const adminEmail = (process.env.ADMIN_EMAIL || 'admin@beatcash.ng').toLowerCase();
  const adminPass = process.env.ADMIN_PASSWORD || 'ChangeMe123!';
  const existingAdmin = await query('SELECT id FROM users WHERE email = $1', [adminEmail]);
  if (!existingAdmin.rows.length) {
    const hash = await bcrypt.hash(adminPass, 10);
    const { rows } = await query(
      `INSERT INTO users (full_name, email, password_hash, role, referral_code, status, email_verified)
       VALUES ($1,$2,$3,'admin',$4,'active', true) RETURNING id`,
      ['Beatcash Admin', adminEmail, hash, genReferralCode()]
    );
    await query('INSERT INTO wallets (user_id) VALUES ($1)', [rows[0].id]);
    console.log(`✔ Admin created: ${adminEmail} / ${adminPass}`);
  } else {
    console.log('• Admin already exists, skipping.');
  }

  // ── Demo user ──
  const demoEmail = 'demo@beatcash.ng';
  const existingDemo = await query('SELECT id FROM users WHERE email = $1', [demoEmail]);
  if (!existingDemo.rows.length) {
    const hash = await bcrypt.hash('Demo1234!', 10);
    const { rows } = await query(
      `INSERT INTO users (full_name, email, password_hash, role, referral_code, status, email_verified)
       VALUES ($1,$2,$3,'user',$4,'active', true) RETURNING id`,
      ['Demo Investor', demoEmail, hash, genReferralCode()]
    );
    await query('INSERT INTO wallets (user_id) VALUES ($1)', [rows[0].id]);
    console.log(`✔ Demo user created: ${demoEmail} / Demo1234!`);
  } else {
    console.log('• Demo user already exists, skipping.');
  }

  // ── Plans (mirrors the landing page: Starter / Growth / Elite) ──
  const plans = [
    { name: 'Starter', weekly_roi_pct: 4, min_amount: 5000, max_amount: 50000, songs_per_day: 1, duration_weeks: 12, is_featured: false, sort_order: 1 },
    { name: 'Growth', weekly_roi_pct: 6, min_amount: 50001, max_amount: 250000, songs_per_day: 2, duration_weeks: 12, is_featured: true, sort_order: 2 },
    { name: 'Elite', weekly_roi_pct: 9, min_amount: 250001, max_amount: null, songs_per_day: 3, duration_weeks: 12, is_featured: false, sort_order: 3 },
  ];
  for (const p of plans) {
    const existing = await query('SELECT id FROM plans WHERE name = $1', [p.name]);
    if (existing.rows.length) { console.log(`• Plan "${p.name}" already exists, skipping.`); continue; }
    await query(
      `INSERT INTO plans (name, weekly_roi_pct, min_amount, max_amount, songs_per_day, duration_weeks, is_featured, sort_order)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [p.name, p.weekly_roi_pct, p.min_amount, p.max_amount, p.songs_per_day, p.duration_weeks, p.is_featured, p.sort_order]
    );
    console.log(`✔ Plan created: ${p.name}`);
  }

  // ── Songs ──
  const songs = [
    { title: 'Naija Sunrise', artist: 'Tomi Bello', cover_emoji: '🌅' },
    { title: 'Lagos Nights', artist: 'DJ Kaptain', cover_emoji: '🌃' },
    { title: ' Owo Ni Koko', artist: 'Chike A.', cover_emoji: '💰' },
    { title: 'Afrobeat Riddim', artist: 'The Kolapo Band', cover_emoji: '🥁' },
    { title: 'Higher Ground', artist: 'Ada Grace', cover_emoji: '🎶' },
  ];
  for (const s of songs) {
    const existing = await query('SELECT id FROM songs WHERE title = $1 AND artist = $2', [s.title, s.artist]);
    if (existing.rows.length) continue;
    await query('INSERT INTO songs (title, artist, cover_emoji, duration_secs) VALUES ($1,$2,$3,30)', [s.title, s.artist, s.cover_emoji]);
  }
  console.log('✔ Songs seeded.');

  // ── Settings ──
  await query(
    `INSERT INTO settings (key, value) VALUES ('platform_mode', '"sandbox"')
     ON CONFLICT (key) DO NOTHING`
  );
  await query(
    `INSERT INTO settings (key, value) VALUES ('payment_methods', '{"card":true,"bank_transfer":true,"btc":true,"stablecoin":true}')
     ON CONFLICT (key) DO NOTHING`
  );
  await query(
    `INSERT INTO settings (key, value) VALUES ('crypto_wallets', '{"btc":"","stablecoin":""}')
     ON CONFLICT (key) DO NOTHING`
  );
  await query(
    `INSERT INTO settings (key, value) VALUES ('smtp_settings',
       '{"host":"","port":587,"secure":false,"username":"","password":"","fromName":"Beatcash NG","fromEmail":""}')
     ON CONFLICT (key) DO NOTHING`
  );

  console.log('\nSeed complete.');
  await pool.end();
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
