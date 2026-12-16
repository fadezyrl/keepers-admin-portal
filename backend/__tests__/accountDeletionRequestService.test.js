/**
 * Public account-deletion request flow tests (require-cache stubs).
 * Run: node --test __tests__/accountDeletionRequestService.test.js
 */
const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const crypto = require('crypto');

const dbPath = path.resolve(__dirname, '../src/config/db.js');
const supabasePath = path.resolve(__dirname, '../src/config/supabase.js');
const auditPath = path.resolve(__dirname, '../src/services/auditService.js');
const authServicePath = path.resolve(__dirname, '../src/services/authService.js');
const outboundMailPath = path.resolve(__dirname, '../src/services/outboundMail.js');
const servicePath = path.resolve(
  __dirname,
  '../src/services/accountDeletionRequestService.js',
);

const MEMBER_ID = '11111111-1111-1111-1111-111111111111';
const EMAIL = 'member@example.com';

let rows;
let otpCalls;
let generateLinkCalls;
let mailCalls;
let verifyOtpImpl;
let executeCalls;
let auditCalls;

function hashToken(plainToken) {
  return crypto.createHash('sha256').update(String(plainToken), 'utf8').digest('hex');
}

function stubDeps() {
  rows = [];
  otpCalls = [];
  generateLinkCalls = [];
  mailCalls = [];
  verifyOtpImpl = async () => ({ data: { user: null }, error: { message: 'fail' } });
  executeCalls = [];
  auditCalls = [];

  require.cache[dbPath] = {
    id: dbPath,
    filename: dbPath,
    loaded: true,
    exports: {
      query: async (sql, params = []) => {
        const text = String(sql);

        if (text.includes('FROM member_profiles') && text.includes('lower(email)')) {
          const match = rows.find(
            (r) =>
              r.table === 'profiles' &&
              String(r.email).toLowerCase() === String(params[0]).toLowerCase() &&
              !r.deleted_at,
          );
          return { rows: match ? [{ id: match.id, email: match.email }] : [] };
        }

        if (text.includes('FROM member_profiles') && text.includes('deleted_at IS NULL')) {
          const match = rows.find(
            (r) => r.table === 'profiles' && r.id === params[0] && !r.deleted_at,
          );
          return { rows: match ? [{ id: match.id }] : [] };
        }

        if (text.includes("SET status = 'superseded'")) {
          rows
            .filter(
              (r) =>
                r.table === 'requests' &&
                r.member_id === params[0] &&
                r.status === 'pending_verification',
            )
            .forEach((r) => {
              r.status = 'superseded';
            });
          return { rows: [] };
        }

        if (text.includes('INSERT INTO account_deletion_requests')) {
          const row = {
            table: 'requests',
            id: `req-${rows.filter((r) => r.table === 'requests').length + 1}`,
            member_id: params[0],
            email: params[1],
            token_hash: params[2],
            status: 'pending_verification',
            expires_at: params[3],
            request_ip: params[4],
            user_agent: params[5],
            verified_at: null,
            processed_at: null,
            failure_reason: null,
          };
          rows.push(row);
          return { rows: [row] };
        }

        if (text.includes('FROM account_deletion_requests') && text.includes('token_hash')) {
          const match = rows.find(
            (r) => r.table === 'requests' && r.token_hash === params[0],
          );
          return { rows: match ? [match] : [] };
        }

        if (
          text.includes('FROM account_deletion_requests') &&
          text.includes('member_id') &&
          text.includes('pending_verification')
        ) {
          const match = rows
            .filter(
              (r) =>
                r.table === 'requests' &&
                r.member_id === params[0] &&
                r.status === 'pending_verification',
            )
            .sort((a, b) => String(b.id).localeCompare(String(a.id)))[0];
          return { rows: match ? [match] : [] };
        }

        if (text.includes("SET status = 'expired'")) {
          const match = rows.find((r) => r.table === 'requests' && r.id === params[0]);
          if (match && match.status === 'pending_verification') match.status = 'expired';
          return { rows: [] };
        }

        if (text.includes("SET status = 'processing'")) {
          const match = rows.find(
            (r) =>
              r.table === 'requests' &&
              r.id === params[0] &&
              r.status === 'pending_verification',
          );
          if (!match) return { rows: [] };
          match.status = 'processing';
          match.verified_at = new Date().toISOString();
          return { rows: [{ id: match.id }] };
        }

        if (text.includes("SET status = 'completed'")) {
          const match = rows.find((r) => r.table === 'requests' && r.id === params[0]);
          if (match) {
            match.status = 'completed';
            match.processed_at = new Date().toISOString();
            if (params[1] && text.includes('failure_reason')) {
              match.failure_reason = params[1];
            }
          }
          return { rows: [] };
        }

        if (text.includes("SET status = 'failed'")) {
          const match = rows.find((r) => r.table === 'requests' && r.id === params[0]);
          if (match) {
            match.status = 'failed';
            match.failure_reason = params[1];
          }
          return { rows: [] };
        }

        return { rows: [] };
      },
    },
  };

  require.cache[supabasePath] = {
    id: supabasePath,
    filename: supabasePath,
    loaded: true,
    exports: {
      getAnonClient: () => ({
        auth: {
          signInWithOtp: async (payload) => {
            otpCalls.push(payload);
            return { data: {}, error: null };
          },
          verifyOtp: async (payload) => verifyOtpImpl(payload),
        },
      }),
      getAdminClient: () => ({
        auth: {
          admin: {
            signOut: async () => ({}),
            generateLink: async (payload) => {
              generateLinkCalls.push(payload);
              return {
                data: {
                  properties: {
                    action_link: 'https://example.com/magic',
                    email_otp: '654321',
                  },
                },
                error: null,
              };
            },
          },
        },
      }),
    },
  };

  delete require.cache[outboundMailPath];
  require.cache[outboundMailPath] = {
    id: outboundMailPath,
    filename: outboundMailPath,
    loaded: true,
    exports: {
      sendOutboundEmail: async (payload) => {
        mailCalls.push(payload);
        return { ok: true, provider: 'smtp', messageId: 'mock-mail' };
      },
      queueOutboundEmail: (payload) => {
        mailCalls.push(payload);
      },
    },
  };

  require.cache[auditPath] = {
    id: auditPath,
    filename: auditPath,
    loaded: true,
    exports: {
      writeAudit: async (payload) => {
        auditCalls.push(payload);
      },
    },
  };

  require.cache[authServicePath] = {
    id: authServicePath,
    filename: authServicePath,
    loaded: true,
    exports: {
      executeAccountDeletion: async (userId, req, meta) => {
        executeCalls.push({ userId, meta });
        const profile = rows.find((r) => r.table === 'profiles' && r.id === userId);
        if (profile) profile.deleted_at = new Date().toISOString();
        return { message: 'Account deleted' };
      },
    },
  };

  delete require.cache[servicePath];
}

function loadService() {
  stubDeps();
  return require('../src/services/accountDeletionRequestService');
}

describe('accountDeletionRequestService', () => {
  beforeEach(() => {
    stubDeps();
  });

  it('returns a generic message and does not email when no account exists', async () => {
    const service = loadService();
    const result = await service.requestAccountDeletion('missing@example.com', {
      ip: '1.2.3.4',
      get: () => 'test-agent',
    });

    assert.equal(result.message, service.GENERIC_REQUEST_MESSAGE);
    assert.equal(otpCalls.length, 0);
    assert.equal(
      rows.filter((r) => r.table === 'requests').length,
      0,
    );
  });

  it('creates a pending request and sends branded verify email for an existing member', async () => {
    const service = loadService();
    rows.push({
      table: 'profiles',
      id: MEMBER_ID,
      email: EMAIL,
      deleted_at: null,
    });

    const result = await service.requestAccountDeletion(EMAIL, {
      ip: '9.9.9.9',
      get: () => 'jest-agent',
    });

    assert.equal(result.message, service.GENERIC_REQUEST_MESSAGE);
    assert.equal(otpCalls.length, 0);
    assert.equal(generateLinkCalls.length, 1);
    assert.equal(generateLinkCalls[0].type, 'magiclink');
    assert.equal(generateLinkCalls[0].email, EMAIL);
    assert.match(
      generateLinkCalls[0].options.redirectTo,
      /\/delete-account\/verify\?token=/,
    );
    assert.equal(mailCalls.length, 1);
    assert.equal(mailCalls[0].to, EMAIL);
    assert.match(mailCalls[0].html, /654321|Confirm|deletion/i);

    const request = rows.find((r) => r.table === 'requests');
    assert.ok(request);
    assert.equal(request.status, 'pending_verification');
    assert.equal(request.member_id, MEMBER_ID);
    assert.equal(auditCalls.length, 1);
    assert.equal(auditCalls[0].action, 'member.account_deletion_requested');
    assert.equal(auditCalls[0].metadata.mailDispatched, true);
    assert.equal(auditCalls[0].metadata.otpDispatched, true);
  });

  it('confirms deletion with a valid token and reuses executeAccountDeletion', async () => {
    const service = loadService();
    const plainToken = crypto.randomBytes(32).toString('base64url');
    rows.push({
      table: 'profiles',
      id: MEMBER_ID,
      email: EMAIL,
      deleted_at: null,
    });
    rows.push({
      table: 'requests',
      id: 'req-1',
      member_id: MEMBER_ID,
      email: EMAIL,
      token_hash: hashToken(plainToken),
      status: 'pending_verification',
      expires_at: new Date(Date.now() + 60_000).toISOString(),
    });

    const result = await service.confirmAccountDeletionWithToken(plainToken, {
      ip: '127.0.0.1',
    });

    assert.match(result.message, /deleted/i);
    assert.equal(executeCalls.length, 1);
    assert.equal(executeCalls[0].userId, MEMBER_ID);
    assert.equal(executeCalls[0].meta.source, 'public_verified_request');
    assert.equal(
      rows.find((r) => r.table === 'requests').status,
      'completed',
    );
  });

  it('rejects expired tokens without deleting', async () => {
    const service = loadService();
    const plainToken = crypto.randomBytes(32).toString('base64url');
    rows.push({
      table: 'profiles',
      id: MEMBER_ID,
      email: EMAIL,
      deleted_at: null,
    });
    rows.push({
      table: 'requests',
      id: 'req-exp',
      member_id: MEMBER_ID,
      email: EMAIL,
      token_hash: hashToken(plainToken),
      status: 'pending_verification',
      expires_at: new Date(Date.now() - 1000).toISOString(),
    });

    await assert.rejects(
      () => service.confirmAccountDeletionWithToken(plainToken, {}),
      (err) => err.code === 'INVALID_TOKEN',
    );
    assert.equal(executeCalls.length, 0);
    assert.equal(rows.find((r) => r.table === 'requests').status, 'expired');
  });

  it('confirms deletion with a valid OTP for the pending request owner', async () => {
    const service = loadService();
    rows.push({
      table: 'profiles',
      id: MEMBER_ID,
      email: EMAIL,
      deleted_at: null,
    });
    rows.push({
      table: 'requests',
      id: 'req-otp',
      member_id: MEMBER_ID,
      email: EMAIL,
      token_hash: hashToken('unused'),
      status: 'pending_verification',
      expires_at: new Date(Date.now() + 60_000).toISOString(),
    });

    verifyOtpImpl = async () => ({
      data: { user: { id: MEMBER_ID }, session: { access_token: 'tmp' } },
      error: null,
    });

    const result = await service.confirmAccountDeletionWithOtp(EMAIL, '123456', {});
    assert.match(result.message, /deleted/i);
    assert.equal(executeCalls.length, 1);
  });

  it('does not reveal validity differences for unknown confirm tokens', async () => {
    const service = loadService();
    await assert.rejects(
      () => service.confirmAccountDeletionWithToken('totally-unknown-token-value', {}),
      (err) =>
        err.code === 'INVALID_TOKEN' &&
        /invalid or has expired/i.test(err.message),
    );
  });
});
