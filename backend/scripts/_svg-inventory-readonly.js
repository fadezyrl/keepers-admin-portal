/**
 * Read-only SVG URL inventory for P1.1 D-SEC-4.
 * Does not modify data. Run: node scripts/_svg-inventory-readonly.js
 */
require('dotenv').config();
const { Client } = require('pg');

const url = process.env.DATABASE_URL || process.env.database_url;
if (!url) {
  console.log('NO_DATABASE_URL');
  process.exit(0);
}

const checks = [
  ['sponsors', 'logo_url'],
  ['hero_slides', 'image_url'],
  ['gallery_items', 'image_url'],
  ['member_profiles', 'avatar_url'],
  ['vehicles', 'image_url'],
  ['trip_media', 'public_url'],
  ['trip_media', 'thumbnail_url'],
  ['member_media', 'public_url'],
  ['documents', 'file_url'],
  ['app_settings', 'value::text'],
];

(async () => {
  const client = new Client({
    connectionString: url,
    ssl: { rejectUnauthorized: false },
  });
  await client.connect();
  for (const [table, col] of checks) {
    try {
      const sql =
        col === 'value::text'
          ? `SELECT key AS id, value::text AS url FROM app_settings
             WHERE value::text ILIKE '%.svg%' OR value::text ILIKE '%image/svg%'
             LIMIT 20`
          : `SELECT id::text AS id, ${col} AS url FROM ${table}
             WHERE ${col} ILIKE '%.svg%' OR ${col} ILIKE '%image/svg%'
             LIMIT 20`;
      const { rows } = await client.query(sql);
      console.log(
        `${table}.${col}: ${rows.length}`,
        rows.map((r) => ({ id: r.id, url: String(r.url).slice(0, 120) })),
      );
    } catch (e) {
      console.log(`${table}.${col}: ERR ${e.message.split('\n')[0]}`);
    }
  }
  await client.end();
})().catch((e) => {
  console.error('QUERY_FAIL', e.message);
  process.exit(1);
});
