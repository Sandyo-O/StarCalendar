// 資料保存：設定 DATABASE_URL（PostgreSQL，例如 Neon、Supabase、Render Postgres）時寫入資料庫，
// 伺服器重啟後自動載回；沒有設定時只存在記憶體（展示用），網站照常運作。
// 做法：各模組仍在記憶體中操作，每次異動後把該筆資料寫入資料庫（write-through）。
const URL_ = process.env.DATABASE_URL;
let pool = null;
let ready = Promise.resolve();

if (URL_) {
  const { Pool } = require('pg');
  const local = /localhost|127\.0\.0\.1/.test(URL_);
  pool = new Pool({ connectionString: URL_, ssl: local ? false : { rejectUnauthorized: false }, max: 3 });
  ready = pool.query(`CREATE TABLE IF NOT EXISTS records (
    kind text NOT NULL,
    id text NOT NULL,
    data jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (kind, id)
  )`);
}

const enabled = () => !!pool;

async function loadAll(kind) {
  if (!pool) return [];
  await ready;
  const { rows } = await pool.query('SELECT data FROM records WHERE kind = $1', [kind]);
  return rows.map((r) => r.data);
}

// 寫入失敗只記錄錯誤，不影響使用者當下的操作
function save(kind, id, data) {
  if (!pool) return Promise.resolve();
  return ready
    .then(() => pool.query(
      `INSERT INTO records (kind, id, data, updated_at) VALUES ($1, $2, $3, now())
       ON CONFLICT (kind, id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
      [kind, id, JSON.stringify(data)],
    ))
    .catch((e) => console.error('[db] 寫入失敗', kind, id, e.message));
}

function remove(kind, id) {
  if (!pool) return Promise.resolve();
  return ready.then(() => pool.query('DELETE FROM records WHERE kind = $1 AND id = $2', [kind, id]))
    .catch((e) => console.error('[db] 刪除失敗', kind, id, e.message));
}

module.exports = { enabled, loadAll, save, remove, ready: () => ready };
