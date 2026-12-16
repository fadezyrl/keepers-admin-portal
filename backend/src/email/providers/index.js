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

function createProviderFromEnv() {
  const name = String(env.emailProvider || 'none').trim().toLowerCase();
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
};
