const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  roleDisplayName,
  rankGroupDisplayName,
  replaceMarshallTerminology,
} = require('../src/constants/roleDisplay');

describe('roleDisplay', () => {
  it('maps club role codes to Ranger terminology', () => {
    assert.equal(roleDisplayName('marshall'), 'Ranger');
    assert.equal(roleDisplayName('pre_marshall'), 'Pre-Ranger');
    assert.equal(roleDisplayName('admin'), 'Admin');
  });

  it('maps progression rank groups', () => {
    assert.equal(rankGroupDisplayName('marshall'), 'Ranger');
    assert.equal(rankGroupDisplayName('pre_marshall'), 'Pre-Ranger');
    assert.equal(rankGroupDisplayName('junior'), 'Junior');
  });

  it('rewrites legacy Marshall wording in free text', () => {
    assert.equal(
      replaceMarshallTerminology('A Marshall rated Pre-Marshall drives'),
      'A Ranger rated Pre-Ranger drives',
    );
  });
});
