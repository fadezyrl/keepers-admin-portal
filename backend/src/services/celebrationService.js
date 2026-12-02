const { query, withTransaction } = require('../config/db');
const { AppError } = require('../utils/AppError');

function mapAchievement(row) {
  if (!row) return null;
  const code = row.achievement_code || row.code;
  const title = row.achievement_title || row.title;
  if (!code && !title) return null;
  return {
    id: row.achievement_id || row.id,
    code,
    title,
    description: row.achievement_description || row.description || null,
    iconKey: row.icon_key || row.achievement_icon_key || 'badge_star',
    achievementType: row.achievement_type || row.type || null,
    awardedAt: row.awarded_at || null,
  };
}

function mapCelebration(row) {
  return {
    id: row.id,
    promotionType: row.promotion_type,
    previousLabel: row.previous_label || null,
    newLabel: row.new_label,
    previousCode: row.previous_code || null,
    newCode: row.new_code || null,
    sourceId: row.source_id,
    status: row.status,
    createdAt: row.created_at,
    openedAt: row.opened_at || null,
    dismissedAt: row.dismissed_at || null,
    headline: "Congratulations! You've been promoted!",
    message:
      row.promotion_type === 'role_promotion'
        ? `Your dedication, commitment and adventures have earned you the ${row.new_label} club role.`
        : `Your dedication, commitment and adventures have brought you to ${row.new_label}.`,
    achievement: mapAchievement(row),
  };
}

async function findAchievementByLevelCode(levelCode) {
  if (!levelCode) return null;
  const res = await query(
    `SELECT * FROM achievements
     WHERE achievement_type = 'driving_level'
       AND level_code = $1
       AND is_active = TRUE
     LIMIT 1`,
    [levelCode],
  );
  return res.rows[0] || null;
}

async function findAchievementByRoleCode(roleCode) {
  if (!roleCode) return null;
  const res = await query(
    `SELECT * FROM achievements
     WHERE achievement_type = 'club_role'
       AND role_code = $1
       AND is_active = TRUE
     LIMIT 1`,
    [roleCode],
  );
  return res.rows[0] || null;
}

/**
 * Idempotent: one celebration + badge per approved driving upgrade request.
 * Call only AFTER the upgrade approval transaction has committed.
 */
async function awardDrivingUpgradeReward({
  userId,
  upgradeRequestId,
  previousLabel = null,
  previousCode = null,
  newLabel,
  newCode,
}) {
  if (!userId || !upgradeRequestId || !newLabel) return null;

  const existing = await query(
    `SELECT id FROM promotion_celebrations
     WHERE promotion_type = 'driving_upgrade' AND source_id = $1`,
    [upgradeRequestId],
  );
  if (existing.rows[0]) {
    return getCelebrationById(existing.rows[0].id, userId);
  }

  const achievement = await findAchievementByLevelCode(newCode);

  const created = await withTransaction(async (client) => {
    let memberAchievementId = null;
    if (achievement) {
      const awarded = await client.query(
        `INSERT INTO member_achievements (
           user_id, achievement_id, source_type, source_id
         ) VALUES ($1,$2,'driving_upgrade',$3)
         ON CONFLICT (source_type, source_id) DO NOTHING
         RETURNING id`,
        [userId, achievement.id, upgradeRequestId],
      );
      if (awarded.rows[0]) {
        memberAchievementId = awarded.rows[0].id;
      } else {
        const prior = await client.query(
          `SELECT id FROM member_achievements
           WHERE source_type = 'driving_upgrade' AND source_id = $1`,
          [upgradeRequestId],
        );
        memberAchievementId = prior.rows[0]?.id || null;
      }

      // If user already holds this badge from another source, keep unique index happy
      if (!memberAchievementId) {
        const byBadge = await client.query(
          `SELECT id FROM member_achievements
           WHERE user_id = $1 AND achievement_id = $2`,
          [userId, achievement.id],
        );
        memberAchievementId = byBadge.rows[0]?.id || null;
      }
    }

    const celeb = await client.query(
      `INSERT INTO promotion_celebrations (
         user_id, promotion_type, previous_label, new_label,
         previous_code, new_code, source_id, achievement_id, member_achievement_id
       ) VALUES ($1,'driving_upgrade',$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (promotion_type, source_id) DO NOTHING
       RETURNING *`,
      [
        userId,
        previousLabel,
        newLabel,
        previousCode,
        newCode || null,
        upgradeRequestId,
        achievement?.id || null,
        memberAchievementId,
      ],
    );

    if (celeb.rows[0]) return celeb.rows[0];

    const again = await client.query(
      `SELECT * FROM promotion_celebrations
       WHERE promotion_type = 'driving_upgrade' AND source_id = $1`,
      [upgradeRequestId],
    );
    return again.rows[0] || null;
  });

  if (!created) return null;
  return getCelebrationById(created.id, userId);
}

/**
 * Idempotent: one celebration + badge per approved club-role promotion request.
 */
async function awardRolePromotionReward({
  userId,
  rolePromotionRequestId,
  previousLabel = null,
  previousCode = null,
  newLabel,
  newCode,
}) {
  if (!userId || !rolePromotionRequestId || !newLabel) return null;

  const existing = await query(
    `SELECT id FROM promotion_celebrations
     WHERE promotion_type = 'role_promotion' AND source_id = $1`,
    [rolePromotionRequestId],
  );
  if (existing.rows[0]) {
    return getCelebrationById(existing.rows[0].id, userId);
  }

  const achievement = await findAchievementByRoleCode(newCode);

  const created = await withTransaction(async (client) => {
    let memberAchievementId = null;
    if (achievement) {
      const awarded = await client.query(
        `INSERT INTO member_achievements (
           user_id, achievement_id, source_type, source_id
         ) VALUES ($1,$2,'role_promotion',$3)
         ON CONFLICT (source_type, source_id) DO NOTHING
         RETURNING id`,
        [userId, achievement.id, rolePromotionRequestId],
      );
      if (awarded.rows[0]) {
        memberAchievementId = awarded.rows[0].id;
      } else {
        const prior = await client.query(
          `SELECT id FROM member_achievements
           WHERE source_type = 'role_promotion' AND source_id = $1`,
          [rolePromotionRequestId],
        );
        memberAchievementId = prior.rows[0]?.id || null;
        if (!memberAchievementId) {
          const byBadge = await client.query(
            `SELECT id FROM member_achievements
             WHERE user_id = $1 AND achievement_id = $2`,
            [userId, achievement.id],
          );
          memberAchievementId = byBadge.rows[0]?.id || null;
        }
      }
    }

    const celeb = await client.query(
      `INSERT INTO promotion_celebrations (
         user_id, promotion_type, previous_label, new_label,
         previous_code, new_code, source_id, achievement_id, member_achievement_id
       ) VALUES ($1,'role_promotion',$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (promotion_type, source_id) DO NOTHING
       RETURNING *`,
      [
        userId,
        previousLabel,
        newLabel,
        previousCode,
        newCode || null,
        rolePromotionRequestId,
        achievement?.id || null,
        memberAchievementId,
      ],
    );

    if (celeb.rows[0]) return celeb.rows[0];
    const again = await client.query(
      `SELECT * FROM promotion_celebrations
       WHERE promotion_type = 'role_promotion' AND source_id = $1`,
      [rolePromotionRequestId],
    );
    return again.rows[0] || null;
  });

  if (!created) return null;
  return getCelebrationById(created.id, userId);
}

async function getCelebrationById(id, userId = null) {
  const params = [id];
  let ownerSql = '';
  if (userId) {
    params.push(userId);
    ownerSql = ` AND pc.user_id = $2`;
  }
  const res = await query(
    `SELECT pc.*,
            a.code AS achievement_code,
            a.title AS achievement_title,
            a.description AS achievement_description,
            a.icon_key AS achievement_icon_key,
            a.achievement_type,
            ma.awarded_at
     FROM promotion_celebrations pc
     LEFT JOIN achievements a ON a.id = pc.achievement_id
     LEFT JOIN member_achievements ma ON ma.id = pc.member_achievement_id
     WHERE pc.id = $1${ownerSql}`,
    params,
  );
  if (!res.rows[0]) return null;
  return mapCelebration(res.rows[0]);
}

async function listPendingCelebrations(userId) {
  const res = await query(
    `SELECT pc.*,
            a.code AS achievement_code,
            a.title AS achievement_title,
            a.description AS achievement_description,
            a.icon_key AS achievement_icon_key,
            a.achievement_type,
            ma.awarded_at
     FROM promotion_celebrations pc
     LEFT JOIN achievements a ON a.id = pc.achievement_id
     LEFT JOIN member_achievements ma ON ma.id = pc.member_achievement_id
     WHERE pc.user_id = $1 AND pc.status = 'pending'
     ORDER BY pc.created_at ASC`,
    [userId],
  );
  return { items: res.rows.map(mapCelebration) };
}

async function listMyAchievements(userId) {
  const res = await query(
    `SELECT ma.id AS member_achievement_id,
            ma.awarded_at,
            ma.source_type,
            ma.source_id,
            a.id AS achievement_id,
            a.code AS achievement_code,
            a.title AS achievement_title,
            a.description AS achievement_description,
            a.icon_key AS achievement_icon_key,
            a.achievement_type
     FROM member_achievements ma
     JOIN achievements a ON a.id = ma.achievement_id
     WHERE ma.user_id = $1 AND a.is_active = TRUE
     ORDER BY ma.awarded_at DESC`,
    [userId],
  );
  return {
    items: res.rows.map((r) => ({
      id: r.member_achievement_id,
      awardedAt: r.awarded_at,
      sourceType: r.source_type,
      sourceId: r.source_id,
      achievement: {
        id: r.achievement_id,
        code: r.achievement_code,
        title: r.achievement_title,
        description: r.achievement_description,
        iconKey: r.achievement_icon_key,
        achievementType: r.achievement_type,
      },
    })),
  };
}

async function listAchievementsForMember(memberId) {
  return listMyAchievements(memberId);
}

async function openCelebration(celebrationId, userId) {
  const existing = await query(
    `SELECT * FROM promotion_celebrations WHERE id = $1`,
    [celebrationId],
  );
  if (!existing.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Celebration not found');
  if (existing.rows[0].user_id !== userId) {
    throw new AppError(403, 'FORBIDDEN', "Cannot open another member's reward");
  }
  if (existing.rows[0].status === 'dismissed') {
    throw new AppError(409, 'ALREADY_DISMISSED', 'This reward was dismissed');
  }

  if (existing.rows[0].status === 'opened') {
    return getCelebrationById(celebrationId, userId);
  }

  await query(
    `UPDATE promotion_celebrations
     SET status = 'opened', opened_at = COALESCE(opened_at, NOW())
     WHERE id = $1 AND user_id = $2 AND status = 'pending'`,
    [celebrationId, userId],
  );
  return getCelebrationById(celebrationId, userId);
}

async function dismissCelebration(celebrationId, userId) {
  const existing = await query(
    `SELECT * FROM promotion_celebrations WHERE id = $1`,
    [celebrationId],
  );
  if (!existing.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Celebration not found');
  if (existing.rows[0].user_id !== userId) {
    throw new AppError(403, 'FORBIDDEN', "Cannot dismiss another member's reward");
  }

  await query(
    `UPDATE promotion_celebrations
     SET status = 'dismissed',
         dismissed_at = NOW()
     WHERE id = $1 AND user_id = $2 AND status IN ('pending', 'opened')`,
    [celebrationId, userId],
  );
  return getCelebrationById(celebrationId, userId);
}

async function listCelebrationsForMemberAdmin(memberId) {
  const res = await query(
    `SELECT pc.*,
            a.code AS achievement_code,
            a.title AS achievement_title,
            a.description AS achievement_description,
            a.icon_key AS achievement_icon_key,
            a.achievement_type,
            ma.awarded_at
     FROM promotion_celebrations pc
     LEFT JOIN achievements a ON a.id = pc.achievement_id
     LEFT JOIN member_achievements ma ON ma.id = pc.member_achievement_id
     WHERE pc.user_id = $1
     ORDER BY pc.created_at DESC
     LIMIT 50`,
    [memberId],
  );
  return { items: res.rows.map(mapCelebration) };
}

module.exports = {
  awardDrivingUpgradeReward,
  awardRolePromotionReward,
  listPendingCelebrations,
  listMyAchievements,
  listAchievementsForMember,
  openCelebration,
  dismissCelebration,
  getCelebrationById,
  listCelebrationsForMemberAdmin,
  mapCelebration,
};
