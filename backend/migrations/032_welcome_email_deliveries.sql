-- 032_welcome_email_deliveries.sql
-- Premium welcome email delivery tracking (approval-triggered).
-- Additive. Do NOT apply remotely without explicit staging/production approval.

CREATE TABLE IF NOT EXISTS public.email_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id UUID NOT NULL REFERENCES public.member_profiles (id) ON DELETE CASCADE,
  template_code TEXT NOT NULL,
  to_email TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sending', 'sent', 'failed')),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  provider TEXT,
  provider_message_id TEXT,
  last_error TEXT,
  idempotency_key TEXT NOT NULL,
  payload_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  sent_at TIMESTAMPTZ,
  last_attempt_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT email_deliveries_idempotency_key_unique UNIQUE (idempotency_key),
  CONSTRAINT email_deliveries_member_template_unique UNIQUE (member_id, template_code)
);

CREATE INDEX IF NOT EXISTS idx_email_deliveries_member_id
  ON public.email_deliveries (member_id);

CREATE INDEX IF NOT EXISTS idx_email_deliveries_status
  ON public.email_deliveries (status)
  WHERE status IN ('pending', 'failed');

COMMENT ON TABLE public.email_deliveries IS
  'Transactional email outbox. status=sent means the provider accepted the request, not inbox delivery confirmation.';
