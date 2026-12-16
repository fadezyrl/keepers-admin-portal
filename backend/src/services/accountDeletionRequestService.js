const crypto = require('crypto');
const { getAnonClient, getAdminClient } = require('../config/supabase');
const { query } = require('../config/db');
const { env } = require('../config/env');
const { AppError } = require('../utils/AppError');
const { writeAudit } = require('./auditService');
const { executeAccountDeletion } = require('./authService');
const { sendOutboundEmail } = require('./outboundMail');
const {
  buildAccountDeletionVerifyEmail,
} = require('../email/templates/accountDeletionVerify');

const GENERIC_REQUEST_MESSAGE =
  'If an account exists for that email, we sent a verification link. Check your inbox and spam folder.';

const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

function hashToken(plainToken) {
  return crypto.createHash('sha256').update(String(plainToken), 'utf8').digest('hex');
}

function normalizeEmail(email) {
  return String(email || '')
    .trim()
    .toLowerCase();
}

function verificationRedirectUrl(plainToken) {
  const base = env.accountDeletionRedirectUrl;
  const url = new URL(base);
  url.searchParams.set('token', plainToken);
  return url.toString();
}

function clientMeta(req) {
  return {
    ip: req?.ip || req?.headers?.['x-forwarded-for'] || null,
    userAgent: req?.get?.('user-agent') || req?.headers?.['user-agent'] || null,
  };
}

async function findActiveMemberByEmail(email) {
  const result = await query(
    `SELECT id, email
     FROM member_profiles
     WHERE lower(email) = lower($1)
       AND deleted_at IS NULL
     LIMIT 1`,
    [email],
  );
  return result.rows[0] || null;
}

async function requestAccountDeletion(emailInput, req) {
  const admin = getAdminClient();
  if (!admin) {
    throw new AppError(503, 'AUTH_NOT_CONFIGURED', 'Supabase Auth is not configured');
  }

  const email = normalizeEmail(emailInput);
  if (!email) {
    throw new AppError(400, 'VALIDATION_ERROR', 'A valid email address is required');
  }

  const member = await findActiveMemberByEmail(email);
  if (!member) {
    return { message: GENERIC_REQUEST_MESSAGE };
  }

  const plainToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashToken(plainToken);
  const expiresAt = new Date(Date.now() + TOKEN_TTL_MS);
  const meta = clientMeta(req);

  await query(
    `UPDATE account_deletion_requests
     SET status = 'superseded', updated_at = NOW()
     WHERE member_id = $1
       AND status = 'pending_verification'`,
    [member.id],
  );

  await query(
    `INSERT INTO account_deletion_requests (
       member_id, email, token_hash, status, expires_at, request_ip, user_agent
     ) VALUES ($1, $2, $3, 'pending_verification', $4, $5, $6)`,
    [member.id, email, tokenHash, expiresAt.toISOString(), meta.ip, meta.userAgent],
  );

  const redirectTo = verificationRedirectUrl(plainToken);
  let otpCode = null;
  let mailOk = false;

  try {
    // Create OTP/magic-link material without Supabase sending its own email.
    const { data: linkData, error: linkError } = await admin.auth.admin.generateLink({
      type: 'magiclink',
      email,
      options: {
        redirectTo,
      },
    });
    if (!linkError && linkData?.properties?.email_otp) {
      otpCode = String(linkData.properties.email_otp);
    }
  } catch (err) {
    console.warn(
      '[account-deletion-request] generateLink failed:',
      err?.message || 'unknown',
    );
  }

  try {
    const mail = buildAccountDeletionVerifyEmail({
      verifyUrl: redirectTo,
      otp: otpCode,
    });
    const sent = await sendOutboundEmail({
      to: email,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
      tags: { type: 'account_deletion_verify' },
    });
    mailOk = Boolean(sent.ok);
    if (!sent.ok && !sent.skipped) {
      console.warn(
        '[account-deletion-request] verify email failed:',
        sent.error || sent.provider,
      );
    }
  } catch (err) {
    console.warn(
      '[account-deletion-request] verify email error:',
      err?.message || 'unknown',
    );
  }

  await writeAudit({
    actorId: member.id,
    action: 'member.account_deletion_requested',
    entityType: 'account_deletion_requests',
    entityId: member.id,
    metadata: {
      channel: 'public_web',
      emailDomain: email.split('@')[1] || null,
      otpDispatched: Boolean(otpCode),
      mailDispatched: mailOk,
    },
    req,
  });

  return { message: GENERIC_REQUEST_MESSAGE };
}

async function loadPendingByToken(plainToken) {
  const tokenHash = hashToken(plainToken);
  const result = await query(
    `SELECT *
     FROM account_deletion_requests
     WHERE token_hash = $1
     LIMIT 1`,
    [tokenHash],
  );
  return result.rows[0] || null;
}

async function markExpired(id) {
  await query(
    `UPDATE account_deletion_requests
     SET status = 'expired', updated_at = NOW()
     WHERE id = $1 AND status = 'pending_verification'`,
    [id],
  );
}

async function processVerifiedRequest(requestRow, req, verificationMethod) {
  const stillActive = await query(
    `SELECT id FROM member_profiles WHERE id = $1 AND deleted_at IS NULL`,
    [requestRow.member_id],
  );
  if (!stillActive.rows[0]) {
    await query(
      `UPDATE account_deletion_requests
       SET status = 'completed',
           verified_at = COALESCE(verified_at, NOW()),
           processed_at = NOW(),
           updated_at = NOW(),
           failure_reason = 'Account was already deleted'
       WHERE id = $1`,
      [requestRow.id],
    );
    return { message: 'Your account has already been deleted.' };
  }

  const claimed = await query(
    `UPDATE account_deletion_requests
     SET status = 'processing', verified_at = NOW(), updated_at = NOW()
     WHERE id = $1 AND status = 'pending_verification'
     RETURNING id`,
    [requestRow.id],
  );
  if (!claimed.rows[0]) {
    throw new AppError(
      400,
      'INVALID_TOKEN',
      'This verification link is invalid or has already been used.',
    );
  }

  try {
    await executeAccountDeletion(requestRow.member_id, req, {
      source: 'public_verified_request',
      requestId: requestRow.id,
      verificationMethod,
    });

    await query(
      `UPDATE account_deletion_requests
       SET status = 'completed', processed_at = NOW(), updated_at = NOW()
       WHERE id = $1`,
      [requestRow.id],
    );

    return {
      message:
        'Your Keepers Adventures account has been deleted. You will no longer be able to sign in.',
    };
  } catch (err) {
    await query(
      `UPDATE account_deletion_requests
       SET status = 'failed',
           failure_reason = $2,
           updated_at = NOW()
       WHERE id = $1`,
      [requestRow.id, String(err.message || 'Deletion failed').slice(0, 500)],
    );
    throw err;
  }
}

async function confirmAccountDeletionWithToken(plainToken, req) {
  if (!plainToken || String(plainToken).length < 16) {
    throw new AppError(
      400,
      'INVALID_TOKEN',
      'This verification link is invalid or has expired.',
    );
  }

  const requestRow = await loadPendingByToken(plainToken);
  if (!requestRow) {
    throw new AppError(
      400,
      'INVALID_TOKEN',
      'This verification link is invalid or has expired.',
    );
  }

  if (requestRow.status === 'completed') {
    return { message: 'Your account has already been deleted.' };
  }

  if (requestRow.status !== 'pending_verification') {
    throw new AppError(
      400,
      'INVALID_TOKEN',
      'This verification link is invalid or has already been used.',
    );
  }

  if (new Date(requestRow.expires_at).getTime() < Date.now()) {
    await markExpired(requestRow.id);
    throw new AppError(
      400,
      'INVALID_TOKEN',
      'This verification link is invalid or has expired.',
    );
  }

  return processVerifiedRequest(requestRow, req, 'email_link_token');
}

async function confirmAccountDeletionWithOtp(emailInput, otp, req) {
  const anon = getAnonClient();
  const admin = getAdminClient();
  if (!anon) {
    throw new AppError(503, 'AUTH_NOT_CONFIGURED', 'Supabase Auth is not configured');
  }

  const email = normalizeEmail(emailInput);
  const token = String(otp || '').trim();
  if (!email || !token) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Email and verification code are required');
  }

  const { data, error } = await anon.auth.verifyOtp({
    email,
    token,
    type: 'email',
  });
  if (error || !data?.user?.id) {
    throw new AppError(
      400,
      'INVALID_TOKEN',
      'Invalid or expired verification code. Request a new deletion link.',
    );
  }

  const result = await query(
    `SELECT *
     FROM account_deletion_requests
     WHERE member_id = $1
       AND status = 'pending_verification'
     ORDER BY created_at DESC
     LIMIT 1`,
    [data.user.id],
  );
  const requestRow = result.rows[0];
  if (!requestRow) {
    throw new AppError(
      400,
      'INVALID_TOKEN',
      'No pending deletion request found. Submit the form again.',
    );
  }

  if (new Date(requestRow.expires_at).getTime() < Date.now()) {
    await markExpired(requestRow.id);
    throw new AppError(
      400,
      'INVALID_TOKEN',
      'This verification code is invalid or has expired.',
    );
  }

  const outcome = await processVerifiedRequest(requestRow, req, 'email_otp');

  // Best-effort: drop the short-lived OTP session created during verification.
  try {
    if (admin && data.session?.access_token) {
      await admin.auth.admin.signOut(data.user.id, 'global');
    }
  } catch {
    // non-fatal — account deletion already removes the Auth user
  }

  return outcome;
}

module.exports = {
  requestAccountDeletion,
  confirmAccountDeletionWithToken,
  confirmAccountDeletionWithOtp,
  GENERIC_REQUEST_MESSAGE,
  hashToken,
};
