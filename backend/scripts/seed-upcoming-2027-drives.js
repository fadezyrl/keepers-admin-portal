/**
 * Idempotent seed: 4 upcoming Keepers drives (Jan–Feb 2027).
 *
 * Usage:
 *   node scripts/seed-upcoming-2027-drives.js --confirm-shared-db
 *
 * Safety:
 * - Refuses the shared Supabase project unless --confirm-shared-db is passed
 *   (local NODE_ENV may be "development" while DATABASE_URL points at prod data).
 * - Does not touch users, registrations, chat, or unrelated trips.
 * - Matched by demo_seed_keys + title+date fallback; re-runs update in place.
 */
require('dotenv').config();
const { Client } = require('pg');
const { resolveLevelCode } = require('../src/services/progressionLevels');

const CONFIRM = process.argv.includes('--confirm-shared-db');
const databaseUrl = process.env.DATABASE_URL || process.env.database_url;

if (!databaseUrl) {
  console.error('Missing DATABASE_URL / database_url');
  process.exit(1);
}

const dbHost = String(databaseUrl).split('@')[1]?.split('/')[0] || '';
const looksShared =
  /supabase\.co|pooler\.supabase\.com/i.test(dbHost) ||
  String(process.env.KEEPERS_ENV || '').toLowerCase() === 'production' ||
  String(process.env.NODE_ENV || '').toLowerCase() === 'production';

if (looksShared && !CONFIRM) {
  console.error(
    [
      'Refusing to write seed trips: DATABASE_URL looks like the shared/live Supabase project.',
      `  host=${dbHost}`,
      `  NODE_ENV=${process.env.NODE_ENV || '(unset)'}`,
      'Re-run with --confirm-shared-db only if you intend to insert into this database.',
    ].join('\n'),
  );
  process.exit(1);
}

/** Existing public covers already uploaded by seed-demo-content (verified live). */
const COVERS = {
  liwa: 'https://vzxaimkywwxigcizupqj.supabase.co/storage/v1/object/public/trips/demo/demo-trip-liwa-dawn/cover.jpg',
  hatta:
    'https://vzxaimkywwxigcizupqj.supabase.co/storage/v1/object/public/trips/demo/demo-trip-hatta-traverse/cover.jpg',
  fossil:
    'https://vzxaimkywwxigcizupqj.supabase.co/storage/v1/object/public/trips/demo/demo-trip-fossil-night/cover.jpg',
  jebel:
    'https://vzxaimkywwxigcizupqj.supabase.co/storage/v1/object/public/trips/demo/demo-trip-jebel-jais/cover.jpg',
};

const DRIVES = [
  {
    demoKey: 'seed-2027-jan09-sweihan-dunes',
    title: 'Sweihan Dunes Dawn Run',
    description:
      'An early-morning convoy through the Sweihan dune fields east of Abu Dhabi. Soft sand, ridge lines, and a controlled recovery drill before the heat builds.',
    destination: 'Sweihan Desert, Abu Dhabi',
    meetingPoint: 'Sweihan Road Rest Stop · Lot A',
    date: '2027-01-09',
    time: '06:00',
    difficulty: 'Moderate',
    category: 'Desert Drives',
    tripType: 'Desert Expedition',
    requiredMembership: 'junior_1',
    minTripsRequired: 0,
    cover: COVERS.liwa,
    maxParticipants: 18,
    vehicleRequirements:
      'Low-range 4x4 · All-terrain tires · Front & rear recovery points · Full tank',
    instructions:
      'Arrive by 05:40 for briefing. Radios on channel 7. Carry 8L water per person and a basic recovery kit.',
    routeSummary: 'Sweihan Gate → East Ridges → Shade Camp → Return',
    locationLabel: 'Sweihan Desert, Abu Dhabi',
    latitude: 24.4667,
    longitude: 55.3167,
  },
  {
    demoKey: 'seed-2027-jan23-hatta-wadi',
    title: 'Hatta Wadi & Ridge Traverse',
    description:
      'Technical mountain tracks and wadi crossings around Hatta. Expect rocky shelves, short climbs, and viewpoint stops for the convoy.',
    destination: 'Hatta, Dubai',
    meetingPoint: 'Hatta Dam Parking',
    date: '2027-01-23',
    time: '07:00',
    difficulty: 'Advanced',
    category: 'Mountain Drives',
    tripType: 'Mountain Traverse',
    requiredMembership: 'intermediate_1',
    minTripsRequired: 1,
    cover: COVERS.hatta,
    maxParticipants: 16,
    vehicleRequirements:
      'High-clearance 4x4 · A/T or M/T tires · Skid plates recommended',
    instructions:
      'Helmets optional for open vehicles. Convoy briefing at 06:45. Abort if flash-flood warnings are active.',
    routeSummary: 'Dam Trail → Wadi Qahfi → Ridge Overlook → Dam return',
    locationLabel: 'Hatta Dam Parking, Dubai',
    latitude: 24.7965,
    longitude: 56.1143,
  },
  {
    demoKey: 'seed-2027-feb06-liwa-camp',
    title: 'Liwa Oasis Overnight Camp',
    description:
      'A Keepers camping drive into Liwa: afternoon dune run, sunset camp setup, and a dawn pack-out. Family-friendly pace with marshall-led sand protocols.',
    destination: 'Liwa Oasis, Abu Dhabi',
    meetingPoint: 'Al Ain Road Rest Area · Gate 3',
    date: '2027-02-06',
    time: '14:00',
    difficulty: 'Moderate',
    category: 'Camping Drives',
    tripType: 'Overnight Camp',
    requiredMembership: 'junior_2',
    minTripsRequired: 1,
    cover: COVERS.fossil,
    maxParticipants: 20,
    vehicleRequirements:
      '4x4 with roof tent or ground tent capacity · Extra fuel · Recovery strap',
    instructions:
      'Bring overnight kit, warm layers, and 10L water per person. Quiet hours from 22:00. No open fires outside designated pits.',
    routeSummary: 'Gate 3 → Moreeb approach → Oasis Camp → Dawn return',
    locationLabel: 'Liwa Oasis, Abu Dhabi',
    latitude: 23.1332,
    longitude: 53.7809,
  },
  {
    demoKey: 'seed-2027-feb20-big-red',
    title: 'Big Red Evening Convoy',
    description:
      'Sunset run on Lahbab’s Big Red dune complex. Guided climbs, soft-sand technique practice, and a short night return under marshall lights.',
    destination: 'Lahbab (Big Red), Dubai',
    meetingPoint: 'Lahbab Desert Parking · Marker 12',
    date: '2027-02-20',
    time: '16:30',
    difficulty: 'Easy',
    category: 'Desert Drives',
    tripType: 'Evening Drive',
    requiredMembership: 'junior_1',
    minTripsRequired: 0,
    cover: COVERS.jebel,
    maxParticipants: 22,
    vehicleRequirements: 'Any capable 4x4 · Working lights · Full spare',
    instructions:
      'Arrive 16:10. Deflate only under marshall instruction. Night lights mandatory after sunset. No solo dune climbs.',
    routeSummary: 'Marker 12 → Big Red face → Bowl circuit → Night exit',
    locationLabel: 'Lahbab Desert, Dubai',
    latitude: 24.9833,
    longitude: 55.5833,
  },
];

async function main() {
  console.log('=== Seed upcoming 2027 drives ===');
  console.log('NODE_ENV', process.env.NODE_ENV || '(unset)');
  console.log('dbHost', dbHost);
  console.log('confirmSharedDb', CONFIRM);

  const client = new Client({
    connectionString: databaseUrl,
    ssl: { rejectUnauthorized: false },
  });
  await client.connect();

  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS public.demo_seed_keys (
        demo_key TEXT PRIMARY KEY,
        entity_type TEXT NOT NULL,
        entity_id UUID,
        notes TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    const organizer = await client.query(
      `
      SELECT mp.id, mp.email
      FROM member_profiles mp
      JOIN user_roles ur ON ur.user_id = mp.id
      JOIN roles r ON r.id = ur.role_id
      WHERE mp.deleted_at IS NULL
        AND r.code IN ('admin', 'super_admin', 'marshall')
      ORDER BY CASE r.code
        WHEN 'super_admin' THEN 0
        WHEN 'admin' THEN 1
        ELSE 2
      END, mp.created_at
      LIMIT 1
    `,
    );
    const organizerId = organizer.rows[0]?.id;
    if (!organizerId) {
      throw new Error('No admin/marshall organizer found');
    }
    console.log('organizer', organizer.rows[0].email, organizerId);

    const levels = await client.query(
      `SELECT id, code FROM membership_levels WHERE is_active = TRUE`,
    );
    const levelByCode = Object.fromEntries(
      levels.rows.map((row) => [row.code, row.id]),
    );

    const results = [];

    for (const drive of DRIVES) {
      const levelCode = resolveLevelCode(drive.requiredMembership);
      const levelId = levelByCode[levelCode] || null;
      if (!levelId) {
        throw new Error(
          `Missing membership level for ${drive.requiredMembership} → ${levelCode}`,
        );
      }

      const keyed = await client.query(
        `SELECT entity_id FROM demo_seed_keys WHERE demo_key = $1`,
        [drive.demoKey],
      );
      let tripId = keyed.rows[0]?.entity_id || null;

      if (!tripId) {
        const byTitle = await client.query(
          `SELECT id FROM trips
           WHERE title = $1 AND trip_date = $2::date AND deleted_at IS NULL
           LIMIT 1`,
          [drive.title, drive.date],
        );
        tripId = byTitle.rows[0]?.id || null;
      }

      if (tripId) {
        await client.query(
          `
          UPDATE trips SET
            title = $1,
            description = $2,
            destination = $3,
            meeting_point = $4,
            trip_date = $5::date,
            trip_time = $6::time,
            difficulty = $7,
            trip_type = $8,
            category = $9,
            required_membership_level_id = $10,
            min_trips_required = $11,
            cover_image_url = $12,
            max_participants = $13,
            vehicle_requirements = $14,
            instructions = $15,
            route_summary = $16,
            location_label = $17,
            latitude = $18,
            longitude = $19,
            organizer_id = $20,
            updated_by = $20,
            status = 'published',
            published_at = COALESCE(published_at, NOW()),
            deleted_at = NULL,
            updated_at = NOW()
          WHERE id = $21
        `,
          [
            drive.title,
            drive.description,
            drive.destination,
            drive.meetingPoint,
            drive.date,
            drive.time,
            drive.difficulty,
            drive.tripType,
            drive.category,
            levelId,
            drive.minTripsRequired,
            drive.cover,
            drive.maxParticipants,
            drive.vehicleRequirements,
            drive.instructions,
            drive.routeSummary,
            drive.locationLabel,
            drive.latitude,
            drive.longitude,
            organizerId,
            tripId,
          ],
        );
        results.push({ action: 'updated', id: tripId, ...drive });
      } else {
        const inserted = await client.query(
          `
          INSERT INTO trips (
            title, description, destination, meeting_point, trip_date, trip_time,
            difficulty, trip_type, category, required_membership_level_id,
            min_trips_required, cover_image_url, max_participants,
            vehicle_requirements, instructions, route_summary, location_label,
            latitude, longitude, organizer_id, created_by, updated_by,
            status, published_at
          ) VALUES (
            $1,$2,$3,$4,$5::date,$6::time,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,
            $18,$19,$20,$20,$20,'published', NOW()
          )
          RETURNING id
        `,
          [
            drive.title,
            drive.description,
            drive.destination,
            drive.meetingPoint,
            drive.date,
            drive.time,
            drive.difficulty,
            drive.tripType,
            drive.category,
            levelId,
            drive.minTripsRequired,
            drive.cover,
            drive.maxParticipants,
            drive.vehicleRequirements,
            drive.instructions,
            drive.routeSummary,
            drive.locationLabel,
            drive.latitude,
            drive.longitude,
            organizerId,
          ],
        );
        tripId = inserted.rows[0].id;
        results.push({ action: 'inserted', id: tripId, ...drive });
      }

      await client.query(
        `
        INSERT INTO demo_seed_keys (demo_key, entity_type, entity_id, notes)
        VALUES ($1, 'trip', $2, $3)
        ON CONFLICT (demo_key) DO UPDATE SET
          entity_id = EXCLUDED.entity_id,
          notes = EXCLUDED.notes,
          updated_at = NOW()
      `,
        [drive.demoKey, tripId, drive.title],
      );
    }

    const verify = await client.query(
      `
      SELECT id, title, trip_date::text AS trip_date, trip_time::text AS trip_time,
             status, category, organizer_id
      FROM trips
      WHERE deleted_at IS NULL
        AND id = ANY($1::uuid[])
      ORDER BY trip_date ASC, trip_time ASC NULLS LAST
    `,
      [results.map((r) => r.id)],
    );

    console.log(
      JSON.stringify(
        {
          summary: {
            inserted: results.filter((r) => r.action === 'inserted').length,
            updated: results.filter((r) => r.action === 'updated').length,
          },
          drives: verify.rows,
        },
        null,
        2,
      ),
    );
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
