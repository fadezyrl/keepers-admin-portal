/**
 * P4 demo seed — clearly marked demonstration content only.
 *
 * Usage (local / approved staging only):
 *   ALLOW_DEMO_SEED=1 node scripts/seed-p4-demo-content.js
 *
 * Safety:
 * - Requires ALLOW_DEMO_SEED=1
 * - Refuses NODE_ENV=production / KEEPERS_ENV=production
 * - Refuses hosts that look like production unless ALLOW_DEMO_SEED_ON_SHARED=1
 * - All titles/codes use [DEMO] prefix
 * - Idempotent via ON CONFLICT / demo codes
 * - Does NOT fabricate real customer activity or payment success
 *
 * Requires migration 031 tables. Does not apply migrations.
 */
require('dotenv').config();
const { Client } = require('pg');

const DEMO = '[DEMO]';
const ALLOW = String(process.env.ALLOW_DEMO_SEED || '') === '1';
const ALLOW_SHARED = String(process.env.ALLOW_DEMO_SEED_ON_SHARED || '') === '1';
const isProd =
  String(process.env.NODE_ENV || '').toLowerCase() === 'production' ||
  String(process.env.KEEPERS_ENV || '').toLowerCase() === 'production';

const databaseUrl = process.env.DATABASE_URL || process.env.database_url;

function looksSharedOrProd(url) {
  const u = String(url || '').toLowerCase();
  return (
    u.includes('onrender.com') ||
    u.includes('vercel.app') ||
    u.includes('amazonaws.com') ||
    u.includes('pooler.supabase.com') ||
    u.includes('supabase.co')
  );
}

async function main() {
  if (!ALLOW) {
    console.error('Refusing: set ALLOW_DEMO_SEED=1 to run this script.');
    process.exit(1);
  }
  if (isProd) {
    console.error('Refusing: production environment.');
    process.exit(1);
  }
  if (!databaseUrl) {
    console.error('Missing DATABASE_URL');
    process.exit(1);
  }
  if (looksSharedOrProd(databaseUrl) && !ALLOW_SHARED) {
    console.error(
      'Refusing: DATABASE_URL looks like a shared/remote Supabase or cloud host.',
    );
    console.error(
      'If the project owner confirmed a non-production demo DB, set ALLOW_DEMO_SEED_ON_SHARED=1.',
    );
    process.exit(1);
  }

  const client = new Client({ connectionString: databaseUrl });
  await client.connect();

  try {
    const tables = await client.query(`
      SELECT to_regclass('public.reward_definitions') AS rewards,
             to_regclass('public.marketplace_listings') AS listings,
             to_regclass('public.community_posts') AS posts,
             to_regclass('public.academy_assessments') AS assessments
    `);
    const row = tables.rows[0];
    if (!row.rewards || !row.listings || !row.posts) {
      console.error(
        'P4 tables missing. Apply migrations 029→030→031 on this database first.',
      );
      process.exit(1);
    }

    const admin = await client.query(`
      SELECT mp.id
      FROM member_profiles mp
      JOIN user_roles ur ON ur.user_id = mp.id
      JOIN roles r ON r.id = ur.role_id
      WHERE r.code IN ('admin', 'super_admin')
        AND mp.deleted_at IS NULL
      ORDER BY mp.created_at ASC
      LIMIT 1
    `);
    const actorId = admin.rows[0]?.id || null;
    if (!actorId) {
      console.warn('No admin member found — marketplace listings will be skipped.');
    }

    // Rewards catalogue
    await client.query(
      `INSERT INTO reward_definitions (code, title, description, category, points_cost, inventory, status, terms)
       VALUES
         ('demo_sticker_pack', $1, $2, 'merchandise', 50, 25, 'active', $3),
         ('demo_training_credit', $4, $5, 'training', 120, 10, 'active', $3),
         ('demo_event_pass', $6, $7, 'events', 200, 5, 'active', $3)
       ON CONFLICT (code) DO UPDATE SET
         title = EXCLUDED.title,
         description = EXCLUDED.description,
         points_cost = EXCLUDED.points_cost,
         inventory = EXCLUDED.inventory,
         status = 'active',
         updated_at = NOW()`,
      [
        `${DEMO} Keepers sticker pack`,
        'Demonstration demonstration reward — not a real merchandise entitlement.',
        'DEMO ONLY — not redeemable for real goods outside approved demo environments.',
        `${DEMO} Academy training credit`,
        'Demonstration demonstration training credit for client walkthroughs.',
        `${DEMO} Community event guest pass`,
        'Demonstration demonstration event benefit for client walkthroughs.',
      ],
    );
    console.log('Rewards: upserted 3 [DEMO] catalogue items');

    // Marketplace listing (published demo)
    if (actorId) {
      const cat = await client.query(
        `SELECT id FROM marketplace_categories WHERE slug = 'merchandise' LIMIT 1`,
      );
      const existing = await client.query(
        `SELECT id FROM marketplace_listings
         WHERE seller_id = $1 AND title = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [actorId, `${DEMO} Recovery strap sample listing`],
      );
      if (!existing.rows[0]) {
        await client.query(
          `INSERT INTO marketplace_listings (
             seller_id, category_id, title, description, listing_type,
             price_cents, currency, inventory, images_json, status, published_at
           ) VALUES ($1,$2,$3,$4,'product',15000,'AED',3,'[]'::jsonb,'published',NOW())`,
          [
            actorId,
            cat.rows[0]?.id || null,
            `${DEMO} Recovery strap sample listing`,
            'Demonstration marketplace listing for client demo. Price and inventory are fictional. Payments are not live.',
          ],
        );
        console.log('Marketplace: created 1 [DEMO] published listing');
      } else {
        console.log('Marketplace: [DEMO] listing already present');
      }
    }

    // Community announcement post
    if (actorId) {
      const post = await client.query(
        `SELECT id FROM community_posts
         WHERE author_id = $1 AND body LIKE $2 AND deleted_at IS NULL
         LIMIT 1`,
        [actorId, `${DEMO}%`],
      );
      if (!post.rows[0]) {
        await client.query(
          `INSERT INTO community_posts (
             author_id, post_type, body, category, status, published_at
           ) VALUES ($1,'announcement',$2,'official','published',NOW())`,
          [
            actorId,
            `${DEMO} Welcome to the Keepers Community demo feed. This post is demonstration content for client walkthrough — not a live member story.`,
          ],
        );
        console.log('Community: created 1 [DEMO] announcement post');
      } else {
        console.log('Community: [DEMO] post already present');
      }
    }

    // Academy assessment (draft → published if manual exists)
    const manual = await client.query(
      `SELECT id, title FROM academy_manuals ORDER BY created_at ASC LIMIT 1`,
    );
    if (manual.rows[0] && row.assessments) {
      const upsert = await client.query(
        `INSERT INTO academy_assessments (manual_id, title, passing_score, max_attempts, is_published)
         VALUES ($1,$2,70,5,TRUE)
         ON CONFLICT (manual_id) DO UPDATE SET
           title = EXCLUDED.title,
           passing_score = 70,
           max_attempts = 5,
           is_published = TRUE,
           updated_at = NOW()
         RETURNING id`,
        [manual.rows[0].id, `${DEMO} Off-road essentials quiz`],
      );
      const assessmentId = upsert.rows[0].id;
      await client.query(`DELETE FROM academy_questions WHERE assessment_id = $1`, [
        assessmentId,
      ]);
      await client.query(
        `INSERT INTO academy_questions (
           assessment_id, prompt, question_type, options_json, correct_json, points, display_order
         ) VALUES
           ($1,$2,'single',$3::jsonb,$4::jsonb,1,0),
           ($1,$5,'single',$6::jsonb,$7::jsonb,1,1),
           ($1,$8,'single',$9::jsonb,$10::jsonb,1,2)`,
        [
          assessmentId,
          `${DEMO} Before entering soft sand, you should:`,
          JSON.stringify([
            'Increase tyre pressure',
            'Reduce tyre pressure appropriately',
            'Disable ABS permanently',
          ]),
          JSON.stringify(['Reduce tyre pressure appropriately']),
          `${DEMO} Convoy radio discipline means:`,
          JSON.stringify([
            'Talk over others freely',
            'Keep transmissions short and clear',
            'Ignore the lead vehicle',
          ]),
          JSON.stringify(['Keep transmissions short and clear']),
          `${DEMO} Recovery straps should be used:`,
          JSON.stringify([
            'Only with rated points and clear danger zones',
            'On any bumper hole',
            'While standing beside the strap',
          ]),
          JSON.stringify(['Only with rated points and clear danger zones']),
        ],
      );
      console.log(
        `Academy: published [DEMO] quiz on manual "${manual.rows[0].title}" (3 questions)`,
      );
    } else {
      console.warn('Academy: no manual or assessments table — skipped quiz seed');
    }

    // Passport stamp definitions already seeded by 031 — note for demo
    const stamps = await client.query(
      `SELECT COUNT(*)::int AS c FROM passport_stamp_definitions WHERE is_active = TRUE`,
    );
    console.log(
      `Passport: ${stamps.rows[0].c} active stamp definitions available (system catalogue)`,
    );

    console.log('');
    console.log('P4 demo seed complete. All seeded rows are marked [DEMO].');
    console.log('Do not present these records as real customer activity.');
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
