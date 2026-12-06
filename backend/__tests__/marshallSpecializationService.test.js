/**
 * Marshall specialization helpers.
 * Run: node --test __tests__/marshallSpecializationService.test.js
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  mapSpecialization,
  MARSHALL_ROLE_CODES,
} = require('../src/services/marshallSpecializationService');

describe('marshall specialization catalog mapping', () => {
  it('maps DB rows to API shape', () => {
    const mapped = mapSpecialization({
      id: '1',
      code: 'desert',
      name: 'Desert Marshall',
      description: 'Desert routes',
      icon_key: 'sun',
      accent_token: 'dune',
      display_order: 50,
      is_active: true,
    });
    assert.equal(mapped.code, 'desert');
    assert.equal(mapped.iconKey, 'sun');
    assert.equal(mapped.accentToken, 'dune');
    assert.equal(mapped.displayOrder, 50);
  });

  it('treats specializations as tags not club roles', () => {
    assert.equal(MARSHALL_ROLE_CODES.has('marshall'), true);
    assert.equal(MARSHALL_ROLE_CODES.has('pre_marshall'), true);
    assert.equal(MARSHALL_ROLE_CODES.has('desert'), false);
    assert.equal(MARSHALL_ROLE_CODES.has('explorer'), false);
  });
});

describe('multi-select semantics', () => {
  it('allows multiple codes without collapsing', () => {
    const assigned = ['desert', 'mountain', 'camping'];
    const next = new Set(assigned);
    next.delete('mountain');
    next.add('explorer');
    assert.deepEqual([...next].sort(), ['camping', 'desert', 'explorer']);
  });
});
