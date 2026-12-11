const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  canViewMemberContactPii,
} = require('../src/services/memberService');

describe('member contact PII gate (P1.1)', () => {
  const memberId = '11111111-1111-1111-1111-111111111111';
  const otherId = '22222222-2222-2222-2222-222222222222';

  it('allows a member to see their own contact fields', () => {
    assert.equal(
      canViewMemberContactPii(
        { id: memberId, roles: ['member'], permissions: [] },
        memberId,
      ),
      true,
    );
  });

  it('denies peer members without admin read permissions', () => {
    assert.equal(
      canViewMemberContactPii(
        { id: otherId, roles: ['member'], permissions: [] },
        memberId,
      ),
      false,
    );
  });

  it('denies peers who only have members.read (P4 directory PII)', () => {
    assert.equal(
      canViewMemberContactPii(
        { id: otherId, roles: ['admin'], permissions: ['members.read'] },
        memberId,
      ),
      false,
    );
  });

  it('allows admins with members.manage / dashboard.read', () => {
    assert.equal(
      canViewMemberContactPii(
        { id: otherId, roles: ['admin'], permissions: ['members.manage'] },
        memberId,
      ),
      true,
    );
    assert.equal(
      canViewMemberContactPii(
        { id: otherId, roles: ['admin'], permissions: ['dashboard.read'] },
        memberId,
      ),
      true,
    );
  });

  it('allows super_admin via hasPermission bypass', () => {
    assert.equal(
      canViewMemberContactPii(
        { id: otherId, roles: ['super_admin'], permissions: [] },
        memberId,
      ),
      true,
    );
  });
});

describe('directory DTO omit wiring', () => {
  const fs = require('fs');
  const path = require('path');
  const source = fs.readFileSync(
    path.join(__dirname, '../src/services/memberService.js'),
    'utf8',
  );

  it('directory calls listMembers with includeContactPii false', () => {
    assert.match(
      source,
      /async function directory[\s\S]*includeContactPii:\s*false/,
    );
  });
});
