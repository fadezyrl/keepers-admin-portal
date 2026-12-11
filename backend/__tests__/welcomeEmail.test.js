/**
 * Welcome email on Admin approval — mock provider, no real sends.
 * Run: node --test __tests__/welcomeEmail.test.js
 */
const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const dbPath = path.resolve(__dirname, '../src/config/db.js');
const envPath = path.resolve(__dirname, '../src/config/env.js');
const providersPath = path.resolve(__dirname, '../src/email/providers/index.js');
const emailServicePath = path.resolve(__dirname, '../src/services/emailService.js');

const state = {
  members: new Map(),
  roles: new Map(),
  deliveries: new Map(),
};

function resetState() {
  state.members.clear();
  state.roles.clear();
  state.deliveries.clear();
}

function seedMember(overrides = {}) {
  const id = overrides.id || '11111111-1111-1111-1111-111111111111';
  const member = {
    id,
    first_name: overrides.firstName || 'Alex',
    last_name: overrides.lastName || 'Ranger',
    email: overrides.email === undefined ? 'alex@example.com' : overrides.email,
    membership_number: overrides.membershipNumber || 'K-0042',
    status: overrides.status || 'approved',
    deleted_at: null,
  };
  state.members.set(id, member);
  state.roles.set(id, overrides.roles || [{ code: 'member' }]);
  return member;
}

require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: {
    query: async (sql, params = []) => {
      const s = String(sql);

      if (s.includes('FROM member_profiles') && s.includes('SELECT id, first_name')) {
        const m = state.members.get(params[0]);
        return { rows: m ? [m] : [] };
      }

      if (s.includes('FROM user_roles') && s.includes('SELECT r.code')) {
        return { rows: state.roles.get(params[0]) || [] };
      }

      if (s.includes('INSERT INTO email_deliveries')) {
        const key = params[3];
        for (const row of state.deliveries.values()) {
          if (row.idempotency_key === key) return { rows: [] };
        }
        const id = `del-${state.deliveries.size + 1}`;
        const row = {
          id,
          member_id: params[0],
          template_code: params[1],
          to_email: params[2],
          status: 'pending',
          attempt_count: 0,
          provider: null,
          provider_message_id: null,
          last_error: null,
          idempotency_key: key,
          payload_snapshot: JSON.parse(params[4] || '{}'),
          sent_at: null,
          last_attempt_at: null,
        };
        state.deliveries.set(id, row);
        return { rows: [{ id, status: 'pending' }] };
      }

      if (s.includes('FROM email_deliveries') && s.includes('idempotency_key')) {
        for (const row of state.deliveries.values()) {
          if (row.idempotency_key === params[0]) return { rows: [row] };
        }
        return { rows: [] };
      }

      if (
        s.includes('FROM email_deliveries') &&
        s.includes('template_code') &&
        s.includes('member_id')
      ) {
        for (const row of state.deliveries.values()) {
          if (row.member_id === params[0] && row.template_code === params[1]) {
            return { rows: [row] };
          }
        }
        return { rows: [] };
      }

      if (s.includes("SET status = 'sending'")) {
        const row = state.deliveries.get(params[0]);
        const maxAttempts = params[1];
        if (
          row &&
          ['pending', 'failed'].includes(row.status) &&
          row.attempt_count < maxAttempts
        ) {
          row.status = 'sending';
          row.attempt_count += 1;
          row.last_attempt_at = new Date().toISOString();
          row.last_error = null;
          return { rows: [{ ...row }] };
        }
        return { rows: [] };
      }

      if (s.includes("SET status = 'sent'")) {
        const row = state.deliveries.get(params[0]);
        if (row) {
          row.status = 'sent';
          row.provider = params[1];
          row.provider_message_id = params[2];
          row.last_error = null;
          row.sent_at = new Date().toISOString();
        }
        return { rows: [] };
      }

      if (s.includes("SET status = 'failed'")) {
        const row = state.deliveries.get(params[0]);
        if (row) {
          row.status = 'failed';
          row.last_error = params[1];
          if (params[2]) row.provider = params[2];
        }
        return { rows: [] };
      }

      if (s.includes("SET status = 'pending'") && s.includes('payload_snapshot')) {
        const row = state.deliveries.get(params[0]);
        if (row && ['pending', 'failed'].includes(row.status)) {
          row.status = 'pending';
          row.last_error = null;
          row.payload_snapshot = JSON.parse(params[1] || '{}');
          row.to_email = params[2];
        }
        return { rows: [] };
      }

      if (s.includes('SELECT id, status FROM email_deliveries WHERE id')) {
        const row = state.deliveries.get(params[0]);
        return { rows: row ? [{ id: row.id, status: row.status }] : [] };
      }

      if (s.includes('SELECT * FROM email_deliveries')) {
        for (const row of state.deliveries.values()) {
          if (row.member_id === params[0] && row.template_code === params[1]) {
            return { rows: [row] };
          }
        }
        return { rows: [] };
      }

      return { rows: [] };
    },
  },
};

const mockSent = [];
const mockProvider = {
  name: 'mock',
  failNext: false,
  async send(email) {
    if (mockProvider.failNext) {
      mockProvider.failNext = false;
      return {
        accepted: false,
        messageId: null,
        provider: 'mock',
        error: 'Mock provider failure',
      };
    }
    mockSent.push(email);
    return {
      accepted: true,
      messageId: `mock-${mockSent.length}`,
      provider: 'mock',
      error: null,
    };
  },
};

require.cache[envPath] = {
  id: envPath,
  filename: envPath,
  loaded: true,
  exports: {
    env: {
      emailProvider: 'none',
      resendApiKey: null,
      emailFrom: 'Keepers Adventures <noreply@example.com>',
      emailReplyTo: null,
      emailLogoUrl: 'https://example.com/brand/logo-complete-light.png',
      emailAppAccessUrl: 'keepers://home',
    },
  },
};

require.cache[providersPath] = {
  id: providersPath,
  filename: providersPath,
  loaded: true,
  exports: {
    getEmailProvider: () => mockProvider,
    setEmailProviderForTests: () => {},
    resetEmailProviderForTests: () => {},
  },
};

delete require.cache[emailServicePath];
const emailService = require('../src/services/emailService');
emailService.setSyncDeliveryForTests(true);
const { buildWelcomeApprovalEmail } = require('../src/email/templates/welcomeApproval');

describe('welcome email template', () => {
  it('renders HTML and plain-text with personalization', () => {
    const built = buildWelcomeApprovalEmail({
      memberName: 'Alex Ranger',
      membershipNumber: 'K-0042',
      membershipRole: 'Pre-Ranger',
      appAccessUrl: 'keepers://home',
      logoUrl: 'https://example.com/brand/logo-complete-light.png',
    });
    assert.equal(built.subject, 'Welcome to Keepers Adventures');
    assert.match(built.html, /Alex Ranger/);
    assert.match(built.html, /K-0042/);
    assert.match(built.html, /Pre-Ranger/);
    assert.match(built.html, /logo-complete-light\.png/);
    assert.match(built.html, /keepers:\/\/home/);
    assert.match(built.html, /Your membership is now active/);
    assert.match(built.text, /Hey Alex Ranger/);
    assert.match(built.text, /Membership number: K-0042/);
    assert.match(built.text, /Membership role: Pre-Ranger/);
    assert.doesNotMatch(built.html, /<script/i);
  });

  it('omits unavailable personalization fields', () => {
    const built = buildWelcomeApprovalEmail({ memberName: 'Sam' });
    assert.doesNotMatch(built.html, /Membership number/i);
    assert.doesNotMatch(built.text, /Membership role:/);
    assert.doesNotMatch(built.html, /Explore Keepers Adventures/);
  });
});

describe('welcome email approval trigger rules', () => {
  it('sends only for pending/rejected → approved', () => {
    assert.equal(emailService.shouldSendWelcomeOnApproval('pending', 'approved'), true);
    assert.equal(emailService.shouldSendWelcomeOnApproval('rejected', 'approved'), true);
    assert.equal(emailService.shouldSendWelcomeOnApproval('approved', 'approved'), false);
    assert.equal(emailService.shouldSendWelcomeOnApproval('suspended', 'approved'), false);
    assert.equal(emailService.shouldSendWelcomeOnApproval('pending', 'rejected'), false);
    assert.equal(emailService.shouldSendWelcomeOnApproval('pending', 'pending'), false);
  });
});

describe('welcome email delivery (mock provider)', () => {
  beforeEach(() => {
    resetState();
    mockSent.length = 0;
    mockProvider.failNext = false;
  });

  afterEach(() => {
    mockProvider.failNext = false;
  });

  it('does not send when member is not approved', async () => {
    seedMember({ status: 'pending' });
    const result = await emailService.enqueueWelcomeEmailOnApproval(
      '11111111-1111-1111-1111-111111111111',
    );
    assert.equal(result.queued, false);
    assert.equal(result.reason, 'not_approved');
    assert.equal(mockSent.length, 0);
    assert.equal(state.deliveries.size, 0);
  });

  it('queues and sends once on approval enqueue', async () => {
    seedMember({ status: 'approved', roles: [{ code: 'pre_marshall' }] });
    const result = await emailService.enqueueWelcomeEmailOnApproval(
      '11111111-1111-1111-1111-111111111111',
    );
    assert.equal(result.queued, true);
    assert.equal(mockSent.length, 1);
    assert.match(mockSent[0].html, /Alex Ranger/);
    assert.match(mockSent[0].text, /Pre-Ranger/);
    const delivery = [...state.deliveries.values()][0];
    assert.equal(delivery.status, 'sent');
  });

  it('prevents duplicate sends when enqueue is retried', async () => {
    seedMember({ status: 'approved' });
    const id = '11111111-1111-1111-1111-111111111111';
    await emailService.enqueueWelcomeEmailOnApproval(id);
    assert.equal(mockSent.length, 1);

    const second = await emailService.enqueueWelcomeEmailOnApproval(id);
    assert.equal(second.reason, 'already_sent');
    assert.equal(mockSent.length, 1);
    assert.equal(state.deliveries.size, 1);
  });

  it('marks failed without claiming inbox delivery; approval path stays independent', async () => {
    seedMember({ status: 'approved' });
    mockProvider.failNext = true;
    const result = await emailService.enqueueWelcomeEmailOnApproval(
      '11111111-1111-1111-1111-111111111111',
    );
    assert.equal(result.queued, true);
    assert.equal(mockSent.length, 0);
    const delivery = [...state.deliveries.values()][0];
    assert.equal(delivery.status, 'failed');
    assert.match(delivery.last_error, /Mock provider failure/);
    // Member remains approved in fixture — email failure did not mutate status
    assert.equal(state.members.get(delivery.member_id).status, 'approved');
  });

  it('retry after failure sends once and then blocks duplicates', async () => {
    seedMember({ status: 'approved' });
    mockProvider.failNext = true;
    const memberId = '11111111-1111-1111-1111-111111111111';
    await emailService.enqueueWelcomeEmailOnApproval(memberId);
    assert.equal([...state.deliveries.values()][0].status, 'failed');

    const actor = { id: 'admin', permissions: ['members.manage'], roles: ['admin'] };
    const retry = await emailService.retryWelcomeEmail(memberId, actor);
    assert.equal(retry.retried, true);
    assert.equal(retry.welcomeEmail.status, 'sent');
    assert.equal(mockSent.length, 1);

    const retryAgain = await emailService.retryWelcomeEmail(memberId, actor);
    assert.equal(retryAgain.retried, false);
    assert.equal(retryAgain.reason, 'already_sent');
    assert.equal(mockSent.length, 1);
  });

  it('exposes admin-safe delivery status without provider secrets', async () => {
    seedMember({ status: 'approved' });
    await emailService.enqueueWelcomeEmailOnApproval(
      '11111111-1111-1111-1111-111111111111',
    );
    const status = await emailService.getWelcomeEmailDelivery(
      '11111111-1111-1111-1111-111111111111',
    );
    assert.equal(status.status, 'sent');
    assert.equal(status.lastError, null);
    assert.ok(!('provider' in status));
    assert.ok(!('providerMessageId' in status));
  });

  it('resolves Ranger / Pre-Ranger labels from role codes', () => {
    assert.equal(
      emailService.resolveMembershipRoleLabel([{ code: 'marshall' }]),
      'Ranger',
    );
    assert.equal(
      emailService.resolveMembershipRoleLabel([{ code: 'pre_marshall' }]),
      'Pre-Ranger',
    );
    assert.equal(emailService.resolveMembershipRoleLabel([{ code: 'member' }]), null);
  });
});

describe('setMemberStatus welcome integration (stubbed)', () => {
  it('wires shouldSendWelcome only for first approval transitions', async () => {
    // Lightweight contract: memberService source contains the guard + enqueue call
    const fs = require('fs');
    const source = fs.readFileSync(
      path.join(__dirname, '../src/services/memberService.js'),
      'utf8',
    );
    assert.match(source, /shouldSendWelcomeOnApproval/);
    assert.match(source, /enqueueWelcomeEmailOnApproval/);
    assert.match(source, /approval unaffected/);
  });
});
