const { randomUUID } = require('crypto');
const { query, withTransaction } = require('../config/db');
const { AppError } = require('../utils/AppError');
const { hasPermission } = require('../middleware/auth');
const { getAdminClient } = require('../config/supabase');
const { createNotification } = require('./notificationService');
const { isUserViewing } = require('./presenceStore');
const { writeAudit } = require('./auditService');
const { validateChatUploadBuffer } = require('../utils/uploadValidation');

const TEXT_MAX = 4000;
const IMAGE_MAX_BYTES = 10 * 1024 * 1024;
const VIDEO_MAX_BYTES = 50 * 1024 * 1024;
const VOICE_MAX_BYTES = 5 * 1024 * 1024;
const VIDEO_MAX_MS = 60 * 1000;
const VOICE_MAX_MS = 120 * 1000;

let socketHub = null;

function setChatSocketHub(hub) {
  socketHub = hub;
}

function emitToConversation(conversationId, event, payload) {
  if (socketHub?.emitToConversation) {
    socketHub.emitToConversation(conversationId, event, payload);
  }
}

function emitToUser(userId, event, payload) {
  if (socketHub?.emitToUser) {
    socketHub.emitToUser(userId, event, payload);
  }
}

function removeUserFromConversationRoom(userId, conversationId) {
  if (socketHub?.removeUserFromConversation) {
    socketHub.removeUserFromConversation(userId, conversationId);
  }
}

function isModerator(actor) {
  return (
    hasPermission(actor, 'chat.moderate') ||
    hasPermission(actor, 'trips.manage') ||
    (actor.roles || []).includes('super_admin') ||
    (actor.roles || []).includes('admin')
  );
}

async function getConversationRow(conversationId, client = null) {
  const q = client ? client.query.bind(client) : query;
  const res = await q(`SELECT * FROM conversations WHERE id = $1`, [conversationId]);
  return res.rows[0] || null;
}

async function getActiveParticipant(conversationId, userId, client = null) {
  const q = client ? client.query.bind(client) : query;
  const res = await q(
    `SELECT * FROM conversation_participants
     WHERE conversation_id = $1 AND user_id = $2 AND is_active = TRUE`,
    [conversationId, userId],
  );
  return res.rows[0] || null;
}

/**
 * Conversation-level ACL. Must be called for every join/send/receipt/media action.
 */
async function assertCanAccessConversation(conversationId, actor, { requireSend = false } = {}) {
  if (!actor?.id) throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  if (!hasPermission(actor, 'chat.read') && !isModerator(actor)) {
    throw new AppError(403, 'FORBIDDEN', 'Chat access not granted');
  }

  const conversation = await getConversationRow(conversationId);
  if (!conversation) throw new AppError(404, 'NOT_FOUND', 'Conversation not found');

  if (isModerator(actor)) {
    if (requireSend && conversation.is_readonly && !hasPermission(actor, 'chat.moderate')) {
      throw new AppError(409, 'CHAT_READONLY', 'Conversation is read-only');
    }
    return { conversation, participant: null, asModerator: true };
  }

  const participant = await getActiveParticipant(conversationId, actor.id);
  if (!participant) {
    throw new AppError(403, 'FORBIDDEN', 'Not a participant in this conversation');
  }

  if (requireSend) {
    if (!hasPermission(actor, 'chat.send')) {
      throw new AppError(403, 'FORBIDDEN', 'Cannot send messages');
    }
    if (conversation.is_readonly || conversation.is_archived) {
      throw new AppError(409, 'CHAT_READONLY', 'Conversation is read-only');
    }
  }

  return { conversation, participant, asModerator: false };
}

async function getTripChatContext(tripId) {
  const res = await query(
    `SELECT id, title, trip_date, cover_image_url, organizer_id, status, deleted_at
     FROM trips WHERE id = $1`,
    [tripId],
  );
  return res.rows[0] || null;
}

async function upsertParticipant(conversationId, userId, roleInChat, { active = true } = {}) {
  const res = await query(
    `INSERT INTO conversation_participants (
       conversation_id, user_id, role_in_chat, is_active, joined_at, left_at
     ) VALUES ($1, $2, $3, $4, NOW(), CASE WHEN $4 THEN NULL ELSE NOW() END)
     ON CONFLICT (conversation_id, user_id) DO UPDATE SET
       role_in_chat = EXCLUDED.role_in_chat,
       is_active = EXCLUDED.is_active,
       left_at = CASE WHEN EXCLUDED.is_active THEN NULL ELSE NOW() END,
       joined_at = CASE
         WHEN conversation_participants.is_active = FALSE AND EXCLUDED.is_active = TRUE
         THEN NOW()
         ELSE conversation_participants.joined_at
       END,
       updated_at = NOW()
     RETURNING *`,
    [conversationId, userId, roleInChat, active],
  );
  return res.rows[0];
}

async function ensureGroupConversation(tripId) {
  const trip = await getTripChatContext(tripId);
  if (!trip || trip.deleted_at) throw new AppError(404, 'NOT_FOUND', 'Trip not found');

  const existing = await query(
    `SELECT * FROM conversations WHERE trip_id = $1 AND type = 'group'`,
    [tripId],
  );
  if (existing.rows[0]) return existing.rows[0];

  const inserted = await query(
    `INSERT INTO conversations (trip_id, type, title)
     VALUES ($1, 'group', $2)
     ON CONFLICT DO NOTHING
     RETURNING *`,
    [tripId, trip.title],
  );
  if (inserted.rows[0]) return inserted.rows[0];
  const again = await query(
    `SELECT * FROM conversations WHERE trip_id = $1 AND type = 'group'`,
    [tripId],
  );
  return again.rows[0];
}

async function ensurePrivateConversation(tripId, memberId) {
  const trip = await getTripChatContext(tripId);
  if (!trip || trip.deleted_at) throw new AppError(404, 'NOT_FOUND', 'Trip not found');
  if (!trip.organizer_id) {
    throw new AppError(409, 'NO_ORGANIZER', 'Trip has no Ranger organizer');
  }
  if (memberId === trip.organizer_id) {
    throw new AppError(400, 'INVALID_PRIVATE', 'Cannot open private chat with yourself');
  }

  const existing = await query(
    `SELECT * FROM conversations
     WHERE trip_id = $1 AND type = 'private' AND private_member_id = $2`,
    [tripId, memberId],
  );
  if (existing.rows[0]) return existing.rows[0];

  const inserted = await query(
    `INSERT INTO conversations (trip_id, type, private_member_id, title)
     VALUES ($1, 'private', $2, $3)
     ON CONFLICT DO NOTHING
     RETURNING *`,
    [tripId, memberId, trip.title],
  );
  if (inserted.rows[0]) {
    await upsertParticipant(inserted.rows[0].id, trip.organizer_id, 'organizer');
    await upsertParticipant(inserted.rows[0].id, memberId, 'member');
    return inserted.rows[0];
  }
  const again = await query(
    `SELECT * FROM conversations
     WHERE trip_id = $1 AND type = 'private' AND private_member_id = $2`,
    [tripId, memberId],
  );
  return again.rows[0];
}

/**
 * Sync group participants from trip membership (registered + organizer + assigned pre-marshalls).
 */
async function syncGroupParticipantsForTrip(tripId) {
  const conversation = await ensureGroupConversation(tripId);
  const trip = await getTripChatContext(tripId);
  if (!trip) return conversation;

  if (trip.organizer_id) {
    await upsertParticipant(conversation.id, trip.organizer_id, 'organizer', { active: true });
  }

  const regs = await query(
    `SELECT user_id FROM trip_registrations
     WHERE trip_id = $1 AND status = 'registered'`,
    [tripId],
  );
  const registeredIds = new Set(regs.rows.map((r) => r.user_id));

  const assigned = await query(
    `SELECT user_id FROM trip_pre_marshall_assignments WHERE trip_id = $1`,
    [tripId],
  );
  const preIds = new Set(assigned.rows.map((r) => r.user_id));

  for (const userId of registeredIds) {
    if (userId === trip.organizer_id) continue;
    await upsertParticipant(conversation.id, userId, 'member', { active: true });
  }
  for (const userId of preIds) {
    if (userId === trip.organizer_id || registeredIds.has(userId)) continue;
    await upsertParticipant(conversation.id, userId, 'pre_marshall', { active: true });
  }

  // Deactivate anyone no longer eligible (except leave moderators who aren't trip-bound)
  const active = await query(
    `SELECT user_id, role_in_chat FROM conversation_participants
     WHERE conversation_id = $1 AND is_active = TRUE`,
    [conversation.id],
  );
  for (const row of active.rows) {
    if (row.role_in_chat === 'moderator') continue;
    const stillOk =
      row.user_id === trip.organizer_id ||
      registeredIds.has(row.user_id) ||
      preIds.has(row.user_id);
    if (!stillOk) {
      await upsertParticipant(conversation.id, row.user_id, row.role_in_chat, {
        active: false,
      });
      removeUserFromConversationRoom(row.user_id, conversation.id);
      emitToUser(row.user_id, 'chat:access.revoked', {
        conversationId: conversation.id,
        tripId,
      });
    }
  }

  if (trip.status === 'cancelled') {
    await query(
      `UPDATE conversations SET is_readonly = TRUE, updated_at = NOW() WHERE id = $1`,
      [conversation.id],
    );
  }

  return conversation;
}

async function revokeUserFromTripChats(tripId, userId) {
  const convos = await query(
    `SELECT id, type FROM conversations WHERE trip_id = $1`,
    [tripId],
  );
  for (const c of convos.rows) {
    await query(
      `UPDATE conversation_participants
       SET is_active = FALSE, left_at = NOW(), updated_at = NOW()
       WHERE conversation_id = $1 AND user_id = $2 AND is_active = TRUE`,
      [c.id, userId],
    );
    removeUserFromConversationRoom(userId, c.id);
    emitToUser(userId, 'chat:access.revoked', {
      conversationId: c.id,
      tripId,
    });
  }
}

async function activateUserOnTripChats(tripId, userId, roleInChat = 'member') {
  const group = await syncGroupParticipantsForTrip(tripId);
  await upsertParticipant(group.id, userId, roleInChat, { active: true });
  // Private chat is created on demand; ensure participant rows if it already exists
  const priv = await query(
    `SELECT id FROM conversations
     WHERE trip_id = $1 AND type = 'private' AND private_member_id = $2`,
    [tripId, userId],
  );
  if (priv.rows[0]) {
    const trip = await getTripChatContext(tripId);
    if (trip?.organizer_id) {
      await upsertParticipant(priv.rows[0].id, trip.organizer_id, 'organizer', {
        active: true,
      });
    }
    await upsertParticipant(priv.rows[0].id, userId, 'member', { active: true });
  }
}

async function signChatUrl(bucket, path, expiresSec = 3600) {
  const admin = getAdminClient();
  if (!admin || !path) return null;
  const { data, error } = await admin.storage
    .from(bucket)
    .createSignedUrl(path, expiresSec);
  if (error) return null;
  return data?.signedUrl || null;
}

function mapAttachment(row, signedUrl) {
  if (!row) return null;
  return {
    id: row.id,
    kind: row.kind,
    mimeType: row.mime_type,
    byteSize: row.byte_size,
    width: row.width,
    height: row.height,
    durationMs: row.duration_ms,
    waveform: row.waveform_json || null,
    thumbnailUrl: row.thumbnail_url,
    url: signedUrl || row.public_url || null,
  };
}

async function mapMessage(row, { includeReceiptSummary = false, viewerId = null } = {}) {
  const [mapped] = await mapMessagesBatch([row], {
    includeReceiptSummary,
    viewerId,
  });
  return mapped;
}

/**
 * Batch-map messages to avoid N+1 attachment/sender/receipt queries on list/sync.
 */
async function mapMessagesBatch(
  rows,
  { includeReceiptSummary = false, viewerId = null } = {},
) {
  if (!rows.length) return [];

  const messageIds = rows.map((r) => r.id);
  const senderIds = [
    ...new Set(rows.map((r) => r.sender_id).filter(Boolean)),
  ];

  const [attRes, sendersRes, receiptsRes, myReceiptsRes] = await Promise.all([
    query(
      `SELECT * FROM message_attachments
       WHERE message_id = ANY($1::uuid[])
       ORDER BY created_at ASC`,
      [messageIds],
    ),
    senderIds.length
      ? query(
          `SELECT mp.id, mp.first_name, mp.last_name, mp.avatar_url,
                  EXISTS (
                    SELECT 1
                    FROM user_roles ur
                    JOIN roles r ON r.id = ur.role_id
                    WHERE ur.user_id = mp.id
                      AND r.code IN ('admin', 'super_admin')
                  ) AS is_admin
           FROM member_profiles mp
           WHERE mp.id = ANY($1::uuid[])`,
          [senderIds],
        )
      : Promise.resolve({ rows: [] }),
    includeReceiptSummary
      ? query(
          `SELECT
             message_id,
             COUNT(*) FILTER (WHERE delivered_at IS NOT NULL)::int AS delivered,
             COUNT(*) FILTER (WHERE read_at IS NOT NULL)::int AS read,
             COUNT(*)::int AS total
           FROM message_receipts
           WHERE message_id = ANY($1::uuid[])
           GROUP BY message_id`,
          [messageIds],
        )
      : Promise.resolve({ rows: [] }),
    viewerId
      ? query(
          `SELECT message_id, delivered_at, read_at FROM message_receipts
           WHERE message_id = ANY($1::uuid[]) AND user_id = $2`,
          [messageIds, viewerId],
        )
      : Promise.resolve({ rows: [] }),
  ]);

  const attachmentsByMessage = new Map();
  for (const a of attRes.rows) {
    const list = attachmentsByMessage.get(a.message_id) || [];
    list.push(a);
    attachmentsByMessage.set(a.message_id, list);
  }

  const senderById = new Map();
  for (const s of sendersRes.rows) {
    senderById.set(s.id, {
      id: s.id,
      name: `${s.first_name} ${s.last_name}`.trim(),
      avatar: s.avatar_url,
      isAdmin: Boolean(s.is_admin),
    });
  }

  const receiptByMessage = new Map();
  for (const r of receiptsRes.rows) {
    receiptByMessage.set(r.message_id, {
      delivered: r.delivered,
      read: r.read,
      total: r.total,
    });
  }

  const myReceiptByMessage = new Map();
  for (const r of myReceiptsRes.rows) {
    myReceiptByMessage.set(r.message_id, {
      delivered_at: r.delivered_at,
      read_at: r.read_at,
    });
  }

  const mapped = [];
  for (const row of rows) {
    const rawAtts = attachmentsByMessage.get(row.id) || [];
    const attachments = [];
    for (const a of rawAtts) {
      const signed = await signChatUrl(a.bucket, a.storage_path);
      attachments.push(mapAttachment(a, signed));
    }

    const isDeleted = Boolean(row.deleted_at);
    mapped.push({
      id: row.id,
      conversationId: row.conversation_id,
      clientMessageId: row.client_message_id,
      type: row.message_type,
      content: isDeleted ? null : row.content,
      replyToMessageId: row.reply_to_message_id,
      sender: row.sender_id ? senderById.get(row.sender_id) || null : null,
      // Soft-deleted messages keep a placeholder in history; media must not remain visible.
      attachments: isDeleted ? [] : attachments,
      createdAt: row.created_at,
      editedAt: row.edited_at,
      deletedAt: row.deleted_at,
      receipt: includeReceiptSummary
        ? receiptByMessage.get(row.id) || { delivered: 0, read: 0, total: 0 }
        : null,
      myReceipt: viewerId ? myReceiptByMessage.get(row.id) || null : null,
    });
  }
  return mapped;
}

async function listActiveRecipientIds(conversationId, excludeUserId = null) {
  const res = await query(
    `SELECT user_id FROM conversation_participants
     WHERE conversation_id = $1 AND is_active = TRUE
       AND ($2::uuid IS NULL OR user_id <> $2)`,
    [conversationId, excludeUserId],
  );
  return res.rows.map((r) => r.user_id);
}

async function sendMessage(conversationId, actor, payload) {
  const { conversation } = await assertCanAccessConversation(conversationId, actor, {
    requireSend: true,
  });

  const type = payload.messageType || payload.type || 'text';
  if (!['text', 'image', 'video', 'voice', 'system'].includes(type)) {
    throw new AppError(400, 'INVALID_TYPE', 'Invalid message type');
  }
  if (type === 'system' && !isModerator(actor)) {
    throw new AppError(403, 'FORBIDDEN', 'Cannot send system messages');
  }

  const content = (payload.content || '').trim();
  if (type === 'text' && !content) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Message text is required');
  }
  if (content.length > TEXT_MAX) {
    throw new AppError(400, 'VALIDATION_ERROR', `Message exceeds ${TEXT_MAX} characters`);
  }

  const clientMessageId = payload.clientMessageId || null;
  if (clientMessageId) {
    const dup = await query(
      `SELECT * FROM messages WHERE conversation_id = $1 AND client_message_id = $2`,
      [conversationId, clientMessageId],
    );
    if (dup.rows[0]) {
      return mapMessage(dup.rows[0], { includeReceiptSummary: true, viewerId: actor.id });
    }
  }

  const attachmentId = payload.attachmentId || null;
  if (['image', 'video', 'voice'].includes(type) && !attachmentId) {
    throw new AppError(400, 'ATTACHMENT_REQUIRED', 'Attachment is required for media messages');
  }

  const { message, recipientIds } = await withTransaction(async (client) => {
    if (attachmentId) {
      const att = await client.query(
        `SELECT * FROM message_attachments
         WHERE id = $1 AND conversation_id = $2 AND uploaded_by = $3 AND message_id IS NULL`,
        [attachmentId, conversationId, actor.id],
      );
      if (!att.rows[0]) {
        throw new AppError(400, 'INVALID_ATTACHMENT', 'Attachment not found or already used');
      }
      if (att.rows[0].kind !== type) {
        throw new AppError(400, 'ATTACHMENT_TYPE_MISMATCH', 'Attachment kind does not match message type');
      }
    }

    if (payload.replyToMessageId) {
      const reply = await client.query(
        `SELECT id FROM messages
         WHERE id = $1 AND conversation_id = $2 AND deleted_at IS NULL`,
        [payload.replyToMessageId, conversationId],
      );
      if (!reply.rows[0]) {
        throw new AppError(400, 'INVALID_REPLY', 'Reply target not found in this conversation');
      }
    }

    const inserted = await client.query(
      `INSERT INTO messages (
         conversation_id, sender_id, message_type, content,
         client_message_id, reply_to_message_id
       ) VALUES ($1,$2,$3,$4,$5,$6)
       RETURNING *`,
      [
        conversationId,
        actor.id,
        type,
        content || null,
        clientMessageId,
        payload.replyToMessageId || null,
      ],
    );
    const msg = inserted.rows[0];

    if (attachmentId) {
      await client.query(
        `UPDATE message_attachments SET message_id = $1 WHERE id = $2`,
        [msg.id, attachmentId],
      );
    }

    const recipients = await client.query(
      `SELECT user_id FROM conversation_participants
       WHERE conversation_id = $1 AND is_active = TRUE AND user_id <> $2`,
      [conversationId, actor.id],
    );
    const ids = recipients.rows.map((r) => r.user_id);

    // Receipt scope defined at send time for active recipients only.
    for (const userId of ids) {
      await client.query(
        `INSERT INTO message_receipts (message_id, user_id)
         VALUES ($1, $2)
         ON CONFLICT (message_id, user_id) DO NOTHING`,
        [msg.id, userId],
      );
    }

    await client.query(
      `UPDATE conversations
       SET last_message_at = $1, updated_at = NOW()
       WHERE id = $2`,
      [msg.created_at, conversationId],
    );

    return { message: msg, recipientIds: ids };
  });

  const mapped = await mapMessage(message, {
    includeReceiptSummary: true,
    viewerId: actor.id,
  });

  emitToConversation(conversationId, 'chat:message.new', { message: mapped });

  // FCM: never treat as delivery proof. Suppress only while user is viewing.
  for (const userId of recipientIds) {
    const viewing = await isUserViewing(conversationId, userId);
    if (viewing) continue;
    const muted = await query(
      `SELECT is_muted FROM conversation_participants
       WHERE conversation_id = $1 AND user_id = $2`,
      [conversationId, userId],
    );
    if (muted.rows[0]?.is_muted) continue;

    const preview =
      type === 'text'
        ? content.slice(0, 120)
        : type === 'image'
          ? 'Sent a photo'
          : type === 'video'
            ? 'Sent a video'
            : type === 'voice'
              ? 'Sent a voice message'
              : 'New message';

    createNotification({
      userId,
      type: 'chat',
      title: mapped.sender?.name || 'Keepers Chat',
      body: preview,
      data: {
        conversationId,
        tripId: conversation.trip_id,
        messageId: message.id,
        screen: `keepers://chat/${conversationId}`,
      },
      idempotencyKey: `chat:${message.id}:${userId}`,
    }).catch(() => undefined);
  }

  return mapped;
}

function toIsoCursor(value) {
  if (value == null || value === '') return null;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid message cursor');
  }
  return d.toISOString();
}

async function listMessages(
  conversationId,
  actor,
  { before = null, after = null, limit = 40 } = {},
) {
  const access = await assertCanAccessConversation(conversationId, actor);
  const safeLimit = Math.min(Math.max(Number(limit) || 40, 1), 100);

  // `after` = newer-than watermark for silent catch-up sync (local-first clients).
  // Mutually exclusive with `before` (older-page cursor).
  if (after && before) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Use either before or after, not both',
    );
  }

  const beforeIso = toIsoCursor(before);
  const afterIso = toIsoCursor(after);

  // Viewer-scoped hide: blocked members stay in the trip/chat for everyone else.
  const hideBlocked = !access.asModerator;
  const params = [conversationId];
  let sql = `
    SELECT * FROM messages
    WHERE conversation_id = $1`;
  if (hideBlocked) {
    params.push(actor.id);
    sql += `
      AND (
        sender_id IS NULL
        OR sender_id = $${params.length}
        OR NOT EXISTS (
          SELECT 1 FROM chat_user_blocks b
          WHERE b.blocker_id = $${params.length}
            AND b.blocked_user_id = messages.sender_id
        )
      )`;
  }

  if (afterIso) {
    // Use >= in SQL then filter in JS: timestamptz can store sub-ms precision, so a
    // JS ISO watermark of "...505Z" may still match the source row under `>`.
    params.push(afterIso);
    sql += ` AND created_at >= $${params.length}::timestamptz`;
    params.push(safeLimit + 5);
    sql += ` ORDER BY created_at ASC LIMIT $${params.length}`;
    const res = await query(sql, params);
    const afterMs = new Date(afterIso).getTime();
    const mapped = await mapMessagesBatch(res.rows, {
      includeReceiptSummary: true,
      viewerId: actor.id,
    });
    const items = mapped
      .filter((m) => new Date(m.createdAt).getTime() > afterMs)
      .slice(0, safeLimit);
    return {
      items,
      nextBefore: null,
      nextAfter: items.length ? items[items.length - 1].createdAt : null,
    };
  }

  if (beforeIso) {
    params.push(beforeIso);
    sql += ` AND created_at < $${params.length}::timestamptz`;
  }
  params.push(safeLimit);
  sql += ` ORDER BY created_at DESC LIMIT $${params.length}`;

  const res = await query(sql, params);
  const chronological = res.rows.slice().reverse();
  const items = await mapMessagesBatch(chronological, {
    includeReceiptSummary: true,
    viewerId: actor.id,
  });
  return {
    items,
    nextBefore: res.rows.length ? res.rows[res.rows.length - 1].created_at : null,
    nextAfter: null,
  };
}

/**
 * Device ACK only — Socket emit / FCM send is NOT delivery proof.
 */
async function ackDelivered(conversationId, actor, messageIds = []) {
  await assertCanAccessConversation(conversationId, actor);
  const ids = (messageIds || []).filter(Boolean);
  if (!ids.length) return { updated: 0 };

  const res = await query(
    `UPDATE message_receipts SET delivered_at = COALESCE(delivered_at, NOW())
     WHERE user_id = $1
       AND message_id = ANY($2::uuid[])
       AND message_id IN (
         SELECT id FROM messages WHERE conversation_id = $3
       )
     RETURNING message_id`,
    [actor.id, ids, conversationId],
  );

  await query(
    `UPDATE conversation_participants
     SET last_delivered_at = NOW(), updated_at = NOW()
     WHERE conversation_id = $1 AND user_id = $2`,
    [conversationId, actor.id],
  );

  for (const row of res.rows) {
    emitToConversation(conversationId, 'chat:receipt.update', {
      conversationId,
      messageId: row.message_id,
      messageIds: [row.message_id],
      userId: actor.id,
      status: 'delivered',
      deliveredAt: new Date().toISOString(),
    });
  }
  return { updated: res.rowCount };
}

async function ackRead(conversationId, actor, { upToMessageId = null } = {}) {
  await assertCanAccessConversation(conversationId, actor);

  let result;
  if (upToMessageId) {
    result = await query(
      `UPDATE message_receipts mr
       SET
         delivered_at = COALESCE(mr.delivered_at, NOW()),
         read_at = COALESCE(mr.read_at, NOW())
       FROM messages m
       WHERE mr.message_id = m.id
         AND m.conversation_id = $1
         AND mr.user_id = $2
         AND m.created_at <= (SELECT created_at FROM messages WHERE id = $3)
         AND mr.read_at IS NULL
       RETURNING mr.message_id`,
      [conversationId, actor.id, upToMessageId],
    );
  } else {
    result = await query(
      `UPDATE message_receipts mr
       SET
         delivered_at = COALESCE(mr.delivered_at, NOW()),
         read_at = COALESCE(mr.read_at, NOW())
       FROM messages m
       WHERE mr.message_id = m.id
         AND m.conversation_id = $1
         AND mr.user_id = $2
         AND mr.read_at IS NULL
       RETURNING mr.message_id`,
      [conversationId, actor.id],
    );
  }

  await query(
    `UPDATE conversation_participants
     SET last_read_at = NOW(),
         last_delivered_at = COALESCE(last_delivered_at, NOW()),
         updated_at = NOW()
     WHERE conversation_id = $1 AND user_id = $2`,
    [conversationId, actor.id],
  );

  emitToConversation(conversationId, 'chat:receipt.update', {
    conversationId,
    userId: actor.id,
    status: 'read',
    readAt: new Date().toISOString(),
    messageIds: result.rows.map((r) => r.message_id),
  });

  return { updated: result.rowCount };
}

async function uploadChatAttachment(conversationId, actor, file, meta = {}) {
  await assertCanAccessConversation(conversationId, actor, { requireSend: true });
  if (!file?.buffer) throw new AppError(400, 'NO_FILE', 'File is required');

  const kind = meta.kind || meta.messageType;
  if (!['image', 'video', 'voice'].includes(kind)) {
    throw new AppError(400, 'INVALID_KIND', 'kind must be image, video, or voice');
  }

  const validated = await validateChatUploadBuffer(file.buffer, file.mimetype, kind);
  if (!validated.ok) {
    throw new AppError(400, validated.code, validated.message);
  }
  const mime = validated.mime;

  const size = file.size || file.buffer.length;
  const max =
    kind === 'image' ? IMAGE_MAX_BYTES : kind === 'video' ? VIDEO_MAX_BYTES : VOICE_MAX_BYTES;
  if (size > max) {
    throw new AppError(400, 'FILE_TOO_LARGE', `Max size for ${kind} is ${max} bytes`);
  }

  const durationMs = meta.durationMs != null ? Number(meta.durationMs) : null;
  if (kind === 'video' && durationMs != null && durationMs > VIDEO_MAX_MS) {
    throw new AppError(400, 'DURATION_TOO_LONG', 'Video max duration is 60 seconds');
  }
  if (kind === 'voice' && durationMs != null && durationMs > VOICE_MAX_MS) {
    throw new AppError(400, 'DURATION_TOO_LONG', 'Voice max duration is 120 seconds');
  }

  const admin = getAdminClient();
  if (!admin) throw new AppError(503, 'STORAGE_NOT_CONFIGURED', 'Storage not configured');

  const ext =
    validated.ext ||
    (file.originalname || mime.split('/')[1] || 'bin').split('.').pop();
  const path = `${conversationId}/${actor.id}/${Date.now()}-${randomUUID()}.${ext}`;
  const { error } = await admin.storage.from('chat').upload(path, file.buffer, {
    contentType: mime,
    upsert: false,
  });
  if (error) throw new AppError(400, 'UPLOAD_FAILED', error.message);

  let waveform = null;
  if (meta.waveform) {
    try {
      waveform = typeof meta.waveform === 'string' ? JSON.parse(meta.waveform) : meta.waveform;
    } catch {
      waveform = null;
    }
  }

  const inserted = await query(
    `INSERT INTO message_attachments (
       uploaded_by, conversation_id, kind, bucket, storage_path,
       mime_type, byte_size, width, height, duration_ms, waveform_json, thumbnail_url
     ) VALUES ($1,$2,$3,'chat',$4,$5,$6,$7,$8,$9,$10,$11)
     RETURNING *`,
    [
      actor.id,
      conversationId,
      kind,
      path,
      mime,
      size,
      meta.width ? Number(meta.width) : null,
      meta.height ? Number(meta.height) : null,
      durationMs,
      waveform ? JSON.stringify(waveform) : null,
      meta.thumbnailUrl || null,
    ],
  );

  const signed = await signChatUrl('chat', path);
  return mapAttachment(inserted.rows[0], signed);
}

async function listInbox(actor, { limit = 50 } = {}) {
  if (!hasPermission(actor, 'chat.read') && !isModerator(actor)) {
    throw new AppError(403, 'FORBIDDEN', 'Chat access not granted');
  }
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);

  // Trips and listings are LEFT JOINed so listing conversations (trip_id NULL) appear.
  // Deleted trips / deleted listings are still hidden by the WHERE below.
  const inboxJoins = `
      LEFT JOIN trips t ON t.id = c.trip_id AND t.deleted_at IS NULL
      LEFT JOIN marketplace_listings ml
        ON ml.id = c.listing_id AND ml.deleted_at IS NULL
      LEFT JOIN member_profiles peer
        ON c.type = 'listing'
       AND peer.id = CASE WHEN ml.seller_id = $1 THEN c.private_member_id ELSE ml.seller_id END`;
  const inboxVisible = `(
        (c.type <> 'listing' AND t.id IS NOT NULL)
        OR (c.type = 'listing' AND ml.id IS NOT NULL)
      )`;
  const inboxListingCols = `
             ml.title AS listing_title,
             ml.seller_id AS listing_seller_id,
             COALESCE(ml.images_json->0->>'url', ml.images_json->>0) AS listing_cover,
             peer.first_name AS peer_first_name,
             peer.last_name AS peer_last_name,
             peer.avatar_url AS peer_avatar_url,`;

  let sql;
  let params;
  if (isModerator(actor)) {
    // Moderators see trip chats broadly, but private marketplace chats only when a participant.
    sql = `
      SELECT c.*, t.title AS trip_title, t.trip_date, t.cover_image_url,
             ${inboxListingCols}
             (
               SELECT COUNT(*)::int FROM message_receipts mr
               JOIN messages m ON m.id = mr.message_id
               WHERE m.conversation_id = c.id
                 AND m.deleted_at IS NULL
                 AND mr.user_id = $1
                 AND mr.read_at IS NULL
             ) AS unread_count,
             (
               SELECT m.content FROM messages m
               WHERE m.conversation_id = c.id AND m.deleted_at IS NULL
               ORDER BY m.created_at DESC LIMIT 1
             ) AS last_content,
             (
               SELECT m.message_type FROM messages m
               WHERE m.conversation_id = c.id AND m.deleted_at IS NULL
               ORDER BY m.created_at DESC LIMIT 1
             ) AS last_type
      FROM conversations c
      ${inboxJoins}
      WHERE ${inboxVisible}
        AND (
          c.type <> 'listing'
          OR EXISTS (
            SELECT 1 FROM conversation_participants cpm
            WHERE cpm.conversation_id = c.id AND cpm.user_id = $1 AND cpm.is_active = TRUE
          )
        )
      ORDER BY c.last_message_at DESC NULLS LAST
      LIMIT $2`;
    params = [actor.id, safeLimit];
  } else {
    sql = `
      SELECT c.*, t.title AS trip_title, t.trip_date, t.cover_image_url,
             ${inboxListingCols}
             (
               SELECT COUNT(*)::int FROM message_receipts mr
               JOIN messages m ON m.id = mr.message_id
               WHERE m.conversation_id = c.id
                 AND m.deleted_at IS NULL
                 AND mr.user_id = $1
                 AND mr.read_at IS NULL
             ) AS unread_count,
             (
               SELECT m.content FROM messages m
               WHERE m.conversation_id = c.id AND m.deleted_at IS NULL
               ORDER BY m.created_at DESC LIMIT 1
             ) AS last_content,
             (
               SELECT m.message_type FROM messages m
               WHERE m.conversation_id = c.id AND m.deleted_at IS NULL
               ORDER BY m.created_at DESC LIMIT 1
             ) AS last_type
      FROM conversations c
      JOIN conversation_participants cp
        ON cp.conversation_id = c.id AND cp.user_id = $1 AND cp.is_active = TRUE
      ${inboxJoins}
      WHERE ${inboxVisible}
      ORDER BY c.last_message_at DESC NULLS LAST
      LIMIT $2`;
    params = [actor.id, safeLimit];
  }

  const res = await query(sql, params);
  return {
    items: res.rows.map((r) => {
      const isListing = r.type === 'listing';
      return {
      id: r.id,
      type: r.type,
      tripId: r.trip_id || null,
      listingId: r.listing_id || null,
      privateMemberId: r.private_member_id,
      tripTitle: isListing ? `Marketplace · ${r.listing_title}` : r.trip_title,
      listingTitle: isListing ? r.listing_title : null,
      listingSellerId: isListing ? r.listing_seller_id : null,
      counterpart: isListing
        ? {
            name: `${r.peer_first_name || ''} ${r.peer_last_name || ''}`.trim() || null,
            avatar: r.peer_avatar_url || null,
          }
        : null,
      tripDate: isListing ? null : r.trip_date,
      coverImage: isListing ? r.listing_cover || null : r.cover_image_url,
      isReadonly: r.is_readonly,
      isArchived: r.is_archived,
      lastMessageAt: r.last_message_at,
      lastPreview:
        r.last_type === 'text'
          ? r.last_content
          : r.last_type
            ? `[${r.last_type}]`
            : null,
      unreadCount: r.unread_count || 0,
      };
    }),
  };
}

async function getListingChatContext(listingId, client = null) {
  const q = client ? client.query.bind(client) : query;
  const res = await q(
    `SELECT id, seller_id, title, status, price_cents, currency, images_json, deleted_at
     FROM marketplace_listings WHERE id = $1`,
    [listingId],
  );
  return res.rows[0] || null;
}

async function getConversation(conversationId, actor) {
  const { conversation } = await assertCanAccessConversation(conversationId, actor);
  const trip = conversation.trip_id
    ? await getTripChatContext(conversation.trip_id)
    : null;
  const listingRow = conversation.listing_id
    ? await getListingChatContext(conversation.listing_id)
    : null;
  const participants = await query(
    `SELECT cp.user_id, cp.role_in_chat, cp.is_active,
            mp.first_name, mp.last_name, mp.avatar_url,
            EXISTS (
              SELECT 1
              FROM user_roles ur
              JOIN roles r ON r.id = ur.role_id
              WHERE ur.user_id = cp.user_id
                AND r.code IN ('admin', 'super_admin')
            ) AS is_admin
     FROM conversation_participants cp
     JOIN member_profiles mp ON mp.id = cp.user_id
     WHERE cp.conversation_id = $1 AND cp.is_active = TRUE
     ORDER BY
       CASE cp.role_in_chat
         WHEN 'organizer' THEN 0
         WHEN 'pre_marshall' THEN 1
         WHEN 'moderator' THEN 2
         ELSE 3
       END,
       mp.first_name`,
    [conversationId],
  );

  const unread = await query(
    `SELECT COUNT(*)::int AS n FROM message_receipts mr
     JOIN messages m ON m.id = mr.message_id
     WHERE m.conversation_id = $1
       AND m.deleted_at IS NULL
       AND mr.user_id = $2
       AND mr.read_at IS NULL`,
    [conversationId, actor.id],
  );

  return {
    id: conversation.id,
    type: conversation.type,
    tripId: conversation.trip_id || null,
    listingId: conversation.listing_id || null,
    privateMemberId: conversation.private_member_id,
    isReadonly: conversation.is_readonly,
    isArchived: conversation.is_archived,
    unreadCount: unread.rows[0]?.n || 0,
    listing:
      conversation.type === 'listing' && listingRow
        ? {
            id: listingRow.id,
            title: listingRow.title,
            images: listingRow.images_json || [],
            sellerId: listingRow.seller_id,
            priceCents: listingRow.price_cents,
            currency: listingRow.currency,
            status: listingRow.status,
          }
        : null,
    trip: trip
      ? {
          id: trip.id,
          title: trip.title,
          date: trip.trip_date,
          coverImage: trip.cover_image_url,
          organizerId: trip.organizer_id,
          status: trip.status,
        }
      : null,
    participants: participants.rows.map((p) => ({
      id: p.user_id,
      name: `${p.first_name} ${p.last_name}`.trim(),
      avatar: p.avatar_url,
      roleInChat: p.role_in_chat,
      isAdmin: Boolean(p.is_admin),
    })),
  };
}

async function openGroupForTrip(tripId, actor) {
  await syncGroupParticipantsForTrip(tripId);
  const conversation = await ensureGroupConversation(tripId);
  await assertCanAccessConversation(conversation.id, actor);
  return getConversation(conversation.id, actor);
}

async function openPrivateForTrip(tripId, actor) {
  const trip = await getTripChatContext(tripId);
  if (!trip) throw new AppError(404, 'NOT_FOUND', 'Trip not found');

  let memberId = actor.id;
  if (isModerator(actor) && actor.id !== trip.organizer_id) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Specify member context via participant flow');
  }

  // Member opens with organizer; organizer cannot invent arbitrary private without member
  if (actor.id === trip.organizer_id) {
    throw new AppError(
      400,
      'USE_MEMBER_THREAD',
      'Rangers open private threads from a participant context',
    );
  }

  // Must be confirmed registrant
  const reg = await query(
    `SELECT status FROM trip_registrations WHERE trip_id = $1 AND user_id = $2`,
    [tripId, memberId],
  );
  if (reg.rows[0]?.status !== 'registered') {
    throw new AppError(403, 'FORBIDDEN', 'Only confirmed participants can open private chat');
  }

  const conversation = await ensurePrivateConversation(tripId, memberId);
  await assertCanAccessConversation(conversation.id, actor);
  return getConversation(conversation.id, actor);
}

async function openPrivateAsMarshall(tripId, memberId, actor) {
  const trip = await getTripChatContext(tripId);
  if (!trip) throw new AppError(404, 'NOT_FOUND', 'Trip not found');
  const can =
    isModerator(actor) ||
    (hasPermission(actor, 'trips.manage_own') && trip.organizer_id === actor.id);
  if (!can) throw new AppError(403, 'FORBIDDEN', 'Not the trip organizer');

  const reg = await query(
    `SELECT status FROM trip_registrations WHERE trip_id = $1 AND user_id = $2`,
    [tripId, memberId],
  );
  if (reg.rows[0]?.status !== 'registered') {
    throw new AppError(403, 'FORBIDDEN', 'Member is not a confirmed participant');
  }

  const conversation = await ensurePrivateConversation(tripId, memberId);
  return getConversation(conversation.id, actor);
}

async function eitherDirectionBlocked(userA, userB) {
  const res = await query(
    `SELECT 1 FROM chat_user_blocks
     WHERE (blocker_id = $1 AND blocked_user_id = $2)
        OR (blocker_id = $2 AND blocked_user_id = $1)
     LIMIT 1`,
    [userA, userB],
  );
  return Boolean(res.rows[0]);
}

/**
 * Open (find-or-create) the buyer<->seller conversation for a marketplace listing.
 * Conversation: type='listing', listing_id set, trip_id NULL, private_member_id = buyer.
 */
async function openListingConversation(listingId, actor) {
  if (!actor?.id) throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  if (
    !hasPermission(actor, 'chat.read') ||
    !hasPermission(actor, 'chat.send') ||
    !hasPermission(actor, 'marketplace.read')
  ) {
    throw new AppError(403, 'FORBIDDEN', 'Chat or marketplace access not granted');
  }

  const listing = await getListingChatContext(listingId);
  if (!listing || listing.deleted_at) {
    throw new AppError(404, 'NOT_FOUND', 'Listing not found');
  }
  if (listing.seller_id === actor.id) {
    throw new AppError(
      400,
      'CANNOT_CHAT_WITH_SELF',
      'You cannot start a chat about your own listing',
    );
  }

  const buyerId = actor.id;
  const existing = await query(
    `SELECT * FROM conversations
     WHERE type = 'listing' AND listing_id = $1 AND private_member_id = $2`,
    [listingId, buyerId],
  );

  // Buyers can only start new chats on published listings; an existing thread on a
  // sold listing stays reachable.
  if (listing.status !== 'published' && !(existing.rows[0] && listing.status === 'sold')) {
    throw new AppError(404, 'NOT_FOUND', 'Listing not available');
  }

  if (await eitherDirectionBlocked(buyerId, listing.seller_id)) {
    throw new AppError(
      403,
      'BLOCKED',
      'You cannot message this seller',
    );
  }

  const seller = await query(
    `SELECT id FROM member_profiles
     WHERE id = $1 AND status = 'approved' AND deleted_at IS NULL`,
    [listing.seller_id],
  );
  if (!seller.rows[0]) {
    throw new AppError(409, 'SELLER_UNAVAILABLE', 'Seller is not available');
  }

  let conversation = existing.rows[0] || null;
  if (!conversation) {
    const inserted = await query(
      `INSERT INTO conversations (trip_id, listing_id, type, private_member_id, title)
       VALUES (NULL, $1, 'listing', $2, $3)
       ON CONFLICT DO NOTHING
       RETURNING *`,
      [listingId, buyerId, listing.title],
    );
    if (inserted.rows[0]) {
      conversation = inserted.rows[0];
      // One-time context message (system, no sender, no receipts => no unread badge).
      const sys = await query(
        `INSERT INTO messages (conversation_id, sender_id, message_type, content)
         VALUES ($1, NULL, 'system', $2)
         RETURNING created_at`,
        [conversation.id, `Inquiry about: ${listing.title}`],
      );
      await query(
        `UPDATE conversations SET last_message_at = $2, updated_at = NOW() WHERE id = $1`,
        [conversation.id, sys.rows[0].created_at],
      );
    } else {
      const again = await query(
        `SELECT * FROM conversations
         WHERE type = 'listing' AND listing_id = $1 AND private_member_id = $2`,
        [listingId, buyerId],
      );
      conversation = again.rows[0];
    }
  }

  await upsertParticipant(conversation.id, listing.seller_id, 'organizer', { active: true });
  await upsertParticipant(conversation.id, buyerId, 'member', { active: true });

  return getConversation(conversation.id, actor);
}

async function softDeleteMessage(messageId, actor, reason) {
  const msg = await query(`SELECT * FROM messages WHERE id = $1`, [messageId]);
  if (!msg.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Message not found');
  const row = msg.rows[0];
  await assertCanAccessConversation(row.conversation_id, actor);

  const canModerate = isModerator(actor);
  const isSender = row.sender_id === actor.id;
  if (!canModerate && !isSender) {
    throw new AppError(403, 'FORBIDDEN', 'Cannot delete this message');
  }

  // Idempotent: already soft-deleted messages stay deleted without duplicate audit noise.
  if (row.deleted_at) {
    return {
      id: messageId,
      deleted: true,
      conversationId: row.conversation_id,
      alreadyDeleted: true,
    };
  }

  await query(
    `UPDATE messages SET deleted_at = NOW(), deleted_by = $1 WHERE id = $2`,
    [actor.id, messageId],
  );
  await query(
    `INSERT INTO chat_moderation_actions (actor_id, action, conversation_id, message_id, reason)
     VALUES ($1, 'delete_message', $2, $3, $4)`,
    [
      actor.id,
      row.conversation_id,
      messageId,
      reason || (isSender && !canModerate ? 'user_delete' : null),
    ],
  );

  emitToConversation(row.conversation_id, 'chat:message.deleted', {
    messageId,
    conversationId: row.conversation_id,
  });
  return {
    id: messageId,
    deleted: true,
    conversationId: row.conversation_id,
    alreadyDeleted: false,
  };
}

module.exports = {
  setChatSocketHub,
  assertCanAccessConversation,
  ensureGroupConversation,
  ensurePrivateConversation,
  syncGroupParticipantsForTrip,
  revokeUserFromTripChats,
  activateUserOnTripChats,
  sendMessage,
  listMessages,
  ackDelivered,
  ackRead,
  uploadChatAttachment,
  listInbox,
  getConversation,
  openGroupForTrip,
  openPrivateForTrip,
  openPrivateAsMarshall,
  openListingConversation,
  softDeleteMessage,
  listActiveRecipientIds,
  TEXT_MAX,
  IMAGE_MAX_BYTES,
  VIDEO_MAX_BYTES,
  VOICE_MAX_BYTES,
};
