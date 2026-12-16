const { env } = require('../../config/env');
const { createResendProvider } = require('./resendProvider');
const { createConsoleProvider } = require('./consoleProvider');
const { createSmtpProvider } = require('./smtpProvider');
const { result } = require('./base');

let overrideProvider = null;

function createNoneProvider() {
  return {
    name: 'none',
    async send() {
      return result({
        accepted: false,
        provider: 'none',
        error:
          'Email provider is not configured (set EMAIL_PROVIDER=smtp|resend|console)',
      });
    },
  };
}

function smtpCredentialsPresent() {
  return Boolean(
    (env.smtpHost || '').trim() &&
      (env.smtpUser || '').trim() &&
      (env.smtpPass || '').trim() &&
      (env.emailFrom || '').trim(),
  );
}

function createProviderFromEnv() {
  let name = String(env.emailProvider || 'none').trim().toLowerCase();
  // If Render/local set SMTP_* but forgot EMAIL_PROVIDER=smtp, still use Gmail.
  if ((name === 'none' || !name) && smtpCredentialsPresent()) {
    name = 'smtp';
  }
  if (name === 'resend') {
    return createResendProvider({
      apiKey: env.resendApiKey,
      from: env.emailFrom,
    });
  }
  if (name === 'smtp') {
    return createSmtpProvider({
      host: env.smtpHost,
      port: env.smtpPort,
      user: env.smtpUser,
      pass: env.smtpPass,
      from: env.emailFrom,
      replyTo: env.emailReplyTo,
    });
  }
  if (name === 'console') {
    return createConsoleProvider();
  }
  return createNoneProvider();
}

/** Safe boolean for /health — never includes secrets. */
function isTransactionalEmailConfigured() {
  const provider = createProviderFromEnv();
  return provider.name === 'smtp' || provider.name === 'resend' || provider.name === 'console';
}

function getConfiguredEmailProviderName() {
  return createProviderFromEnv().name;
}

function getEmailProvider() {
  if (overrideProvider) return overrideProvider;
  return createProviderFromEnv();
}

/** Test hook — inject a mock provider without changing env. */
function setEmailProviderForTests(provider) {
  overrideProvider = provider;
}

function resetEmailProviderForTests() {
  overrideProvider = null;
}

module.exports = {
  getEmailProvider,
  setEmailProviderForTests,
  resetEmailProviderForTests,
  createResendProvider,
  createConsoleProvider,
  createSmtpProvider,
  createNoneProvider,
  smtpCredentialsPresent,
  isTransactionalEmailConfigured,
  getConfiguredEmailProviderName,
};
