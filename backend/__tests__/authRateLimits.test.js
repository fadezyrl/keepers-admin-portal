const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

describe('auth route rate limit wiring (P1.1)', () => {
  const source = fs.readFileSync(
    path.join(__dirname, '../src/routes/authRoutes.js'),
    'utf8',
  );

  it('defines dedicated limiters for signup, forgot, reset, and refresh', () => {
    assert.match(source, /const signupLimiter = rateLimit\(/);
    assert.match(source, /const forgotPasswordLimiter = rateLimit\(/);
    assert.match(source, /const resetPasswordLimiter = rateLimit\(/);
    assert.match(source, /const refreshLimiter = rateLimit\(/);
    assert.match(source, /max:\s*10/);
    assert.match(source, /max:\s*5/);
    assert.match(source, /max:\s*30/);
  });

  it('applies limiters on the sensitive auth routes', () => {
    assert.match(source, /\/signup'[\s\S]*?signupLimiter/);
    assert.match(source, /\/forgot-password'[\s\S]*?forgotPasswordLimiter/);
    assert.match(source, /\/reset-password'[\s\S]*?resetPasswordLimiter/);
    assert.match(source, /\/refresh'[\s\S]*?refreshLimiter/);
  });

  it('preserves account-deletion limiters', () => {
    assert.match(source, /accountDeletionRequestLimiter/);
    assert.match(source, /accountDeletionConfirmLimiter/);
  });
});
