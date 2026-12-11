const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  env,
  isAcademyMediaSigningConfigured,
  assertProductionSecurityHints,
} = require('../src/config/env');

describe('Academy signing config helpers (P1)', () => {
  it('reports configured when dedicated or revalidate secret is set', () => {
    const prevDedicated = env.academyMediaSigningSecret;
    const prevRevalidate = env.revalidateSecret;
    env.academyMediaSigningSecret = 'dedicated';
    env.revalidateSecret = null;
    try {
      assert.equal(isAcademyMediaSigningConfigured(), true);
    } finally {
      env.academyMediaSigningSecret = prevDedicated;
      env.revalidateSecret = prevRevalidate;
    }
  });

  it('reports not configured when both secrets are empty', () => {
    const prevDedicated = env.academyMediaSigningSecret;
    const prevRevalidate = env.revalidateSecret;
    env.academyMediaSigningSecret = null;
    env.revalidateSecret = '';
    try {
      assert.equal(isAcademyMediaSigningConfigured(), false);
    } finally {
      env.academyMediaSigningSecret = prevDedicated;
      env.revalidateSecret = prevRevalidate;
    }
  });

  it('warns in production when Academy signing is not configured', () => {
    const prevDedicated = env.academyMediaSigningSecret;
    const prevRevalidate = env.revalidateSecret;
    const prevNodeEnv = env.nodeEnv;
    env.academyMediaSigningSecret = null;
    env.revalidateSecret = null;
    env.nodeEnv = 'production';
    try {
      const warnings = assertProductionSecurityHints();
      assert.ok(warnings.some((w) => /ACADEMY_MEDIA_SIGNING_SECRET/.test(w)));
    } finally {
      env.academyMediaSigningSecret = prevDedicated;
      env.revalidateSecret = prevRevalidate;
      env.nodeEnv = prevNodeEnv;
    }
  });

  it('does not warn outside production when Academy signing is absent', () => {
    const prevDedicated = env.academyMediaSigningSecret;
    const prevRevalidate = env.revalidateSecret;
    const prevNodeEnv = env.nodeEnv;
    env.academyMediaSigningSecret = null;
    env.revalidateSecret = null;
    env.nodeEnv = 'development';
    try {
      assert.deepEqual(assertProductionSecurityHints(), []);
    } finally {
      env.academyMediaSigningSecret = prevDedicated;
      env.revalidateSecret = prevRevalidate;
      env.nodeEnv = prevNodeEnv;
    }
  });
});

describe('health route Academy flag wiring', () => {
  it('includes academyMediaSigningConfigured boolean in health handler source', () => {
    const fs = require('fs');
    const path = require('path');
    const source = fs.readFileSync(
      path.join(__dirname, '../src/routes/index.js'),
      'utf8',
    );
    assert.match(source, /academyMediaSigningConfigured/);
    assert.match(source, /isAcademyMediaSigningConfigured/);
    assert.doesNotMatch(source, /academyMediaSigningSecret/);
  });
});
