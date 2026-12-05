-- Public account-deletion requests (email-verified web flow).
-- Tokens are stored hashed; plaintext only appears in the verification email link.
-- Additive only.

CREATE TABLE IF NOT EXISTS public.account_deletion_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id UUID NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_verification'
    CHECK (status IN (
      'pending_verification',
      'superseded',
      'expired',
      'processing',
      'completed',
      'failed'
    )),
  expires_at TIMESTAMPTZ NOT NULL,
  verified_at TIMESTAMPTZ,
  processed_at TIMESTAMPTZ,
  failure_reason TEXT,
  request_ip TEXT,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT account_deletion_requests_token_hash_unique UNIQUE (token_hash)
);

CREATE INDEX IF NOT EXISTS idx_account_deletion_requests_member_status
  ON public.account_deletion_requests (member_id, status);

CREATE INDEX IF NOT EXISTS idx_account_deletion_requests_email_created
  ON public.account_deletion_requests (lower(email), created_at DESC);

CREATE INDEX IF NOT EXISTS idx_account_deletion_requests_pending_expires
  ON public.account_deletion_requests (expires_at)
  WHERE status = 'pending_verification';

ALTER TABLE public.account_deletion_requests ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE public.account_deletion_requests IS
  'Email-verified public account deletion requests. Deletion runs only after token/OTP ownership proof.';

INSERT INTO public.schema_migrations (id, notes)
VALUES (
  '022_account_deletion_requests',
  'Public account deletion request table with hashed verification tokens'
)
ON CONFLICT (id) DO NOTHING;
