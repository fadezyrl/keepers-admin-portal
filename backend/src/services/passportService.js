const { query } = require('../config/db');
const { AppError } = require('../utils/AppError');
const { assertPermission, hasPermission } = require('../middleware/auth');
const { writeAudit } = require('./auditService');
const crypto = require('crypto');

async function tryIssueStamp(userId, stampCode, { sourceType, sourceId, issuedBy = null, verificationStatus = 'system', metadata = {} } = {}) {
  const def = await query(
    `SELECT id FROM passport_stamp_definitions WHERE code = $1 AND is_active = TRUE`,
    [stampCode],
  );
  if (!def.rows[0]) return null;
  const res = await query(
    `INSERT INTO member_passport_stamps (
       user_id, stamp_definition_id, source_type, source_id, verification_status, issued_by, metadata
     ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)
     ON CONFLICT (user_id, stamp_definition_id, source_type, source_id) DO NOTHING
     RETURNING *`,
    [
      userId,
      def.rows[0].id,
      sourceType || 'system',
      sourceId || null,
      verificationStatus,
      issuedBy,
      JSON.stringify(metadata),
    ],
  );
  return res.rows[0] || null;
}

async function getPassport(actor, userId) {
  assertPermission(actor, 'passport.read');
  const targetId = userId || actor.id;
  const isSelf = targetId === actor.id;
  const canManage = hasPermission(actor, 'passport.manage');

  if (!isSelf && !canManage) {
    const privacy = await query(
      `SELECT public_enabled FROM passport_privacy WHERE user_id = $1`,
      [targetId],
    );
    if (!privacy.rows[0]?.public_enabled) {
      // Followers or same club: allow basic passport summary for approved members viewing peers
      // without private fields — still no contact PII.
    }
  }

  const profile = await query(
    `SELECT mp.id, mp.first_name, mp.last_name, mp.username, mp.avatar_url,
            mp.membership_number, mp.completed_trips,
            ml.code AS membership_code, ml.display_name AS membership_display_name,
            ml.rank AS membership_rank
     FROM member_profiles mp
     LEFT JOIN membership_levels ml ON ml.id = mp.membership_level_id
     WHERE mp.id = $1 AND mp.deleted_at IS NULL`,
    [targetId],
  );
  if (!profile.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Member not found');

  const stamps = await query(
    `SELECT s.*, d.code, d.name, d.description, d.category, d.icon_key
     FROM member_passport_stamps s
     JOIN passport_stamp_definitions d ON d.id = s.stamp_definition_id
     WHERE s.user_id = $1
     ORDER BY s.issued_at DESC`,
    [targetId],
  );

  const achievements = await query(
    `SELECT ma.id, ma.awarded_at, a.code, a.title, a.description, a.icon_key, a.achievement_type
     FROM member_achievements ma
     JOIN achievements a ON a.id = ma.achievement_id
     WHERE ma.user_id = $1
     ORDER BY ma.awarded_at DESC
     LIMIT 50`,
    [targetId],
  );

  const trips = await query(
    `SELECT t.id, t.title, t.trip_date, t.status, t.location_label
     FROM trip_attendance ta
     JOIN trips t ON t.id = ta.trip_id
     WHERE ta.user_id = $1 AND ta.attended = TRUE AND t.deleted_at IS NULL
     ORDER BY t.trip_date DESC NULLS LAST
     LIMIT 40`,
    [targetId],
  );

  const academy = await query(
    `SELECT c.id, c.certificate_code, c.issued_at, m.title AS manual_title, m.slug AS manual_slug
     FROM academy_certificates c
     JOIN academy_manuals m ON m.id = c.manual_id
     WHERE c.user_id = $1
     ORDER BY c.issued_at DESC`,
    [targetId],
  );

  const privacy = await query(`SELECT * FROM passport_privacy WHERE user_id = $1`, [targetId]);

  const p = profile.rows[0];
  return {
    member: {
      id: p.id,
      firstName: p.first_name,
      lastName: p.last_name,
      username: p.username,
      avatarUrl: p.avatar_url,
      membershipNumber: p.membership_number,
      membershipDisplayName: p.membership_display_name,
      membershipCode: p.membership_code,
      membershipRank: p.membership_rank,
      completedTrips: p.completed_trips || 0,
    },
    stamps: stamps.rows.map((s) => ({
      id: s.id,
      code: s.code,
      name: s.name,
      description: s.description,
      category: s.category,
      iconKey: s.icon_key,
      verificationStatus: s.verification_status,
      sourceType: s.source_type,
      sourceId: s.source_id,
      issuedAt: s.issued_at,
      isVerified: s.verification_status === 'system' || s.verification_status === 'admin',
    })),
    progressionAchievements: achievements.rows.map((a) => ({
      id: a.id,
      code: a.code,
      title: a.title,
      description: a.description,
      iconKey: a.icon_key,
      type: a.achievement_type,
      awardedAt: a.awarded_at,
    })),
    adventureHistory: trips.rows.map((t) => ({
      tripId: t.id,
      title: t.title,
      tripDate: t.trip_date,
      status: t.status,
      locationLabel: t.location_label,
    })),
    academyCertificates: academy.rows.map((c) => ({
      id: c.id,
      certificateCode: c.certificate_code,
      manualTitle: c.manual_title,
      manualSlug: c.manual_slug,
      issuedAt: c.issued_at,
    })),
    privacy: {
      publicEnabled: !!privacy.rows[0]?.public_enabled,
      hasShareToken: !!privacy.rows[0]?.share_token && !privacy.rows[0]?.share_token_revoked_at,
    },
    note: 'Passport aggregates existing progression, attendance and Academy records. It does not replace the 21-level system.',
  };
}

async function listStampDefinitions(actor) {
  assertPermission(actor, 'passport.read');
  const res = await query(
    `SELECT * FROM passport_stamp_definitions WHERE is_active = TRUE ORDER BY display_order ASC`,
  );
  return {
    items: res.rows.map((d) => ({
      id: d.id,
      code: d.code,
      name: d.name,
      description: d.description,
      category: d.category,
      iconKey: d.icon_key,
      issuingRule: d.issuing_rule,
    })),
  };
}

async function adminIssueStamp(actor, body = {}, req) {
  assertPermission(actor, 'passport.manage');
  if (!body.userId || !body.stampCode) {
    throw new AppError(400, 'VALIDATION_ERROR', 'userId and stampCode required');
  }
  const issued = await tryIssueStamp(body.userId, body.stampCode, {
    sourceType: body.sourceType || 'admin',
    sourceId: body.sourceId || crypto.randomUUID(),
    issuedBy: actor.id,
    verificationStatus: 'admin',
    metadata: body.metadata || {},
  });
  if (!issued) {
    throw new AppError(409, 'ALREADY_ISSUED_OR_UNKNOWN', 'Stamp already issued or definition missing');
  }
  await writeAudit({
    actorId: actor.id,
    action: 'passport.stamp.issue',
    entityType: 'member_passport_stamp',
    entityId: issued.id,
    metadata: { userId: body.userId, stampCode: body.stampCode },
    req,
  });
  return { id: issued.id, issuedAt: issued.issued_at };
}

async function setPassportPrivacy(actor, body = {}) {
  assertPermission(actor, 'passport.read');
  const enabled = !!body.publicEnabled;
  let token = null;
  if (enabled) {
    token = crypto.randomBytes(24).toString('hex');
  }
  await query(
    `INSERT INTO passport_privacy (user_id, public_enabled, share_token, share_token_revoked_at, updated_at)
     VALUES ($1,$2,$3,NULL,NOW())
     ON CONFLICT (user_id) DO UPDATE SET
       public_enabled = EXCLUDED.public_enabled,
       share_token = CASE WHEN EXCLUDED.public_enabled THEN COALESCE(passport_privacy.share_token, EXCLUDED.share_token) ELSE passport_privacy.share_token END,
       share_token_revoked_at = CASE WHEN EXCLUDED.public_enabled THEN NULL ELSE NOW() END,
       updated_at = NOW()`,
    [actor.id, enabled, token],
  );
  const row = await query(`SELECT * FROM passport_privacy WHERE user_id = $1`, [actor.id]);
  return {
    publicEnabled: row.rows[0].public_enabled,
    shareToken: row.rows[0].public_enabled ? row.rows[0].share_token : null,
  };
}

async function getPublicPassportByToken(token) {
  const privacy = await query(
    `SELECT * FROM passport_privacy
     WHERE share_token = $1 AND public_enabled = TRUE AND share_token_revoked_at IS NULL`,
    [token],
  );
  if (!privacy.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Passport link unavailable');
  // Minimal public view — no email/phone
  const actor = {
    id: privacy.rows[0].user_id,
    permissions: ['passport.read'],
    roles: [],
  };
  const full = await getPassport(actor, privacy.rows[0].user_id);
  return {
    member: full.member,
    stamps: full.stamps.filter((s) => s.isVerified),
    adventureCount: full.member.completedTrips,
    public: true,
  };
}

module.exports = {
  tryIssueStamp,
  getPassport,
  listStampDefinitions,
  adminIssueStamp,
  setPassportPrivacy,
  getPublicPassportByToken,
};
