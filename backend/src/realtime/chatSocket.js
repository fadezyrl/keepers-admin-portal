const { Server } = require('socket.io');
const { getAdminClient, getAnonClient } = require('../config/supabase');
const { loadAuthContext, hasPermission } = require('../middleware/auth');
const {
  setViewing,
  touchViewing,
  getPresenceMode,
} = require('../services/presenceStore');
const chatService = require('../services/chatService');
const convoyLiveService = require('../services/convoyLiveService');
const { query } = require('../config/db');

/**
 * Socket.IO chat hub (+ P3 live convoy rooms on the same server).
 * Safeguard: JWT alone is not enough — every join/send/receipt/media path
 * re-checks conversation ACL via chatService.assertCanAccessConversation.
 * Convoy rooms re-check trip participant / session membership.
 */
function createChatSocketServer(httpServer, { corsOrigins = [] } = {}) {
  const io = new Server(httpServer, {
    path: '/socket.io',
    cors: {
      origin: corsOrigins.length ? corsOrigins : true,
      credentials: true,
    },
  });

  /** userId -> Set(socket.id) */
  const userSockets = new Map();

  function trackSocket(userId, socketId) {
    if (!userSockets.has(userId)) userSockets.set(userId, new Set());
    userSockets.get(userId).add(socketId);
  }

  function untrackSocket(userId, socketId) {
    const set = userSockets.get(userId);
    if (!set) return;
    set.delete(socketId);
    if (set.size === 0) userSockets.delete(userId);
  }

  const hub = {
    io,
    emitToConversation(conversationId, event, payload) {
      io.to(`conversation:${conversationId}`).emit(event, payload);
    },
    emitToConvoySession(sessionId, event, payload) {
      io.to(`convoy:${sessionId}`).emit(event, payload);
    },
    emitToUser(userId, event, payload) {
      io.to(`user:${userId}`).emit(event, payload);
    },
    removeUserFromConversation(userId, conversationId) {
      const set = userSockets.get(userId);
      if (!set) return;
      for (const sid of set) {
        const sock = io.sockets.sockets.get(sid);
        if (sock) sock.leave(`conversation:${conversationId}`);
      }
    },
    presenceMode: () => getPresenceMode(),
  };

  chatService.setChatSocketHub(hub);
  convoyLiveService.setConvoySocketHub(hub);

  async function assertConvoySocketAccess(user, sessionId) {
    const sess = await query(
      `SELECT s.id, s.trip_id, s.status, t.organizer_id
       FROM convoy_live_sessions s
       JOIN trips t ON t.id = s.trip_id
       WHERE s.id = $1`,
      [sessionId],
    );
    const session = sess.rows[0];
    if (!session || session.status !== 'active') {
      const err = new Error('Session not active');
      err.code = 'NOT_FOUND';
      throw err;
    }
    if (session.organizer_id === user.id) return session;
    if (hasPermission(user, 'trips.manage') || hasPermission(user, 'adventure.convoy.manage')) {
      return session;
    }
    const reg = await query(
      `SELECT id FROM trip_registrations
       WHERE trip_id = $1 AND user_id = $2 AND status = 'registered'`,
      [session.trip_id, user.id],
    );
    if (!reg.rows[0]) {
      const err = new Error('Not authorized for convoy');
      err.code = 'FORBIDDEN';
      throw err;
    }
    return session;
  }

  io.use(async (socket, next) => {
    try {
      const token =
        socket.handshake.auth?.token ||
        (socket.handshake.headers.authorization || '').replace(/^Bearer\s+/i, '');
      if (!token) return next(new Error('UNAUTHORIZED'));

      const client = getAdminClient() || getAnonClient();
      if (!client) return next(new Error('AUTH_NOT_CONFIGURED'));

      const { data, error } = await client.auth.getUser(token);
      if (error || !data?.user) return next(new Error('UNAUTHORIZED'));

      const ctx = await loadAuthContext(data.user.id);
      if (!ctx.profile || ctx.profile.status !== 'approved' || ctx.profile.deleted_at) {
        return next(new Error('FORBIDDEN'));
      }

      socket.user = {
        id: data.user.id,
        email: data.user.email,
        profile: ctx.profile,
        roles: ctx.roles,
        permissions: ctx.permissions,
      };
      socket.deviceId =
        socket.handshake.auth?.deviceId ||
        socket.handshake.headers['x-device-id'] ||
        socket.id;
      return next();
    } catch (err) {
      return next(err);
    }
  });

  io.on('connection', (socket) => {
    const user = socket.user;
    trackSocket(user.id, socket.id);
    socket.join(`user:${user.id}`);

    socket.emit('chat:ready', {
      userId: user.id,
      presenceMode: getPresenceMode(),
    });

    // Track joins ourselves — socket.rooms can already be empty in disconnect.
    socket.data.joinedConversations = new Set();
    socket.data.joinedConvoySessions = new Set();

    socket.on('convoy:join', async (payload, ack) => {
      try {
        const sessionId = payload?.sessionId;
        if (!sessionId) throw new Error('sessionId required');
        await assertConvoySocketAccess(user, sessionId);
        socket.join(`convoy:${sessionId}`);
        socket.data.joinedConvoySessions.add(sessionId);
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') {
          ack({
            ok: false,
            error: {
              code: err.code || 'FORBIDDEN',
              message: err.message || 'Join failed',
            },
          });
        }
      }
    });

    socket.on('convoy:leave', async (payload, ack) => {
      try {
        const sessionId = payload?.sessionId;
        if (sessionId) {
          socket.leave(`convoy:${sessionId}`);
          socket.data.joinedConvoySessions.delete(sessionId);
        }
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') {
          ack({ ok: false, error: { message: err.message } });
        }
      }
    });

    socket.on('chat:join', async (payload, ack) => {
      try {
        const conversationId = payload?.conversationId;
        if (!conversationId) throw new Error('conversationId required');
        // ACL on every join
        await chatService.assertCanAccessConversation(conversationId, user);
        socket.join(`conversation:${conversationId}`);
        socket.data.joinedConversations.add(conversationId);
        // Do NOT mark viewing here — client sends chat:presence.viewing when
        // the thread is actually on-screen. Join alone must not suppress FCM.
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') {
          ack({
            ok: false,
            error: {
              code: err.code || 'FORBIDDEN',
              message: err.message || 'Join failed',
            },
          });
        }
      }
    });

    socket.on('chat:leave', async (payload, ack) => {
      try {
        const conversationId = payload?.conversationId;
        if (conversationId) {
          socket.leave(`conversation:${conversationId}`);
          socket.data.joinedConversations.delete(conversationId);
          await setViewing(conversationId, user.id, socket.deviceId, false);
        }
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') {
          ack({ ok: false, error: { message: err.message } });
        }
      }
    });

    socket.on('chat:presence.viewing', async (payload, ack) => {
      try {
        const conversationId = payload?.conversationId;
        if (!conversationId) throw new Error('conversationId required');
        await chatService.assertCanAccessConversation(conversationId, user);
        const viewing = payload?.viewing !== false;
        await setViewing(conversationId, user.id, socket.deviceId, viewing);
        if (viewing) await touchViewing(conversationId, user.id, socket.deviceId);
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') {
          ack({ ok: false, error: { message: err.message } });
        }
      }
    });

    socket.on('chat:typing', async (payload) => {
      try {
        const conversationId = payload?.conversationId;
        if (!conversationId) return;
        await chatService.assertCanAccessConversation(conversationId, user);
        socket.to(`conversation:${conversationId}`).emit('chat:typing', {
          conversationId,
          userId: user.id,
          isTyping: Boolean(payload?.isTyping),
        });
      } catch {
        // ignore unauthorized typing
      }
    });

    socket.on('chat:message.send', async (payload, ack) => {
      try {
        const conversationId = payload?.conversationId;
        if (!conversationId) throw new Error('conversationId required');
        // ACL inside sendMessage
        const message = await chatService.sendMessage(conversationId, user, payload);
        if (typeof ack === 'function') ack({ ok: true, message });
      } catch (err) {
        if (typeof ack === 'function') {
          ack({
            ok: false,
            error: {
              code: err.code || 'SEND_FAILED',
              message: err.message || 'Send failed',
            },
          });
        }
      }
    });

    socket.on('chat:receipt.delivered', async (payload, ack) => {
      try {
        const conversationId = payload?.conversationId;
        const messageIds = payload?.messageIds || [];
        if (!conversationId) throw new Error('conversationId required');
        // ACL + only updates this user's receipt rows (device ACK)
        const result = await chatService.ackDelivered(
          conversationId,
          user,
          messageIds,
        );
        if (typeof ack === 'function') ack({ ok: true, ...result });
      } catch (err) {
        if (typeof ack === 'function') {
          ack({ ok: false, error: { message: err.message } });
        }
      }
    });

    socket.on('chat:receipt.read', async (payload, ack) => {
      try {
        const conversationId = payload?.conversationId;
        if (!conversationId) throw new Error('conversationId required');
        const result = await chatService.ackRead(conversationId, user, {
          upToMessageId: payload?.upToMessageId || null,
        });
        if (typeof ack === 'function') ack({ ok: true, ...result });
      } catch (err) {
        if (typeof ack === 'function') {
          ack({ ok: false, error: { message: err.message } });
        }
      }
    });

    socket.on('disconnect', async () => {
      untrackSocket(user.id, socket.id);
      const joined = socket.data.joinedConversations || new Set();
      for (const conversationId of joined) {
        await setViewing(conversationId, user.id, socket.deviceId, false);
      }
      joined.clear();
      const convoyJoined = socket.data.joinedConvoySessions || new Set();
      convoyJoined.clear();
    });
  });

  return hub;
}

module.exports = { createChatSocketServer };
