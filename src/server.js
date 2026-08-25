require('dotenv').config();
const cron = require('node-cron');
const app = require('./app');
const { runWeeklyROI } = require('./jobs/roiEngine');
const { pool } = require('./config/db');

const PORT = process.env.PORT || 4000;

async function start() {
  try {
    await pool.query('SELECT 1');
    console.log('[db] Connected to PostgreSQL');
  } catch (err) {
    console.error('[db] Failed to connect to PostgreSQL:', err.message);
    console.error('    Make sure PostgreSQL is running and DATABASE_URL / PG* env vars are correct.');
    process.exit(1);
  }

  app.listen(PORT, () => {
    console.log(`Beatcash API running on http://localhost:${PORT} (payment mode: ${process.env.PAYMENT_MODE || 'sandbox'})`);
  });

  // Run the ROI engine once a day at 01:00 server time.
  // Each investment is only actually paid when its own 7-day cycle is due,
  // so a daily tick is enough to catch every user's weekly payout date.
  cron.schedule('0 1 * * *', async () => {
    console.log('[cron] Running weekly ROI engine...');
    try {
      const summary = await runWeeklyROI();
      console.log('[cron] ROI engine summary:', summary);
    } catch (err) {
      console.error('[cron] ROI engine failed:', err);
    }
  });
}

start();
