-- ============================================================================
-- Keepers Adventures 4x4 — Migration 033: Marketplace classifieds redesign
-- Additive only. Safe to re-run (IF NOT EXISTS / guarded constraint swaps).
--  * marketplace_listings: condition, location_text, contact opt-in, 'sold' status
--  * marketplace_favourites
--  * conversations: support listing (buyer <-> seller) chats without a trip
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Listing classifieds columns
-- ---------------------------------------------------------------------------
ALTER TABLE public.marketplace_listings
  ADD COLUMN IF NOT EXISTS condition TEXT,
  ADD COLUMN IF NOT EXISTS location_text TEXT,
  ADD COLUMN IF NOT EXISTS show_contact_phone BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS contact_phone TEXT;

ALTER TABLE public.marketplace_listings
  DROP CONSTRAINT IF EXISTS marketplace_listings_condition_check;
ALTER TABLE public.marketplace_listings
  ADD CONSTRAINT marketplace_listings_condition_check
  CHECK (condition IS NULL OR condition IN ('new', 'used'));

COMMENT ON COLUMN public.marketplace_listings.contact_phone IS
  'Optional per-listing contact number. Never exposed unless show_contact_phone = TRUE.';

-- ---------------------------------------------------------------------------
-- 2. Listing status: add 'sold'
--    031 declared an inline (auto-named) CHECK on status. Drop any CHECK on this
--    table that constrains status (by definition, so the auto-generated name does
--    not matter) and re-add one named constraint.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN
    SELECT con.conname
    FROM pg_constraint con
    WHERE con.conrelid = 'public.marketplace_listings'::regclass
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ILIKE '%status%'
      AND pg_get_constraintdef(con.oid) ILIKE '%pending_review%'
  LOOP
    EXECUTE format('ALTER TABLE public.marketplace_listings DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE public.marketplace_listings
  DROP CONSTRAINT IF EXISTS marketplace_listings_status_check;
ALTER TABLE public.marketplace_listings
  ADD CONSTRAINT marketplace_listings_status_check
  CHECK (status IN ('draft', 'pending_review', 'published', 'rejected', 'archived', 'sold'));

CREATE INDEX IF NOT EXISTS idx_marketplace_listings_seller
  ON public.marketplace_listings (seller_id, updated_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_marketplace_listings_category_published
  ON public.marketplace_listings (category_id, published_at DESC)
  WHERE deleted_at IS NULL AND status = 'published';

-- ---------------------------------------------------------------------------
-- 3. Favourites
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.marketplace_favourites (
  user_id UUID NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  listing_id UUID NOT NULL REFERENCES public.marketplace_listings(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, listing_id)
);

CREATE INDEX IF NOT EXISTS idx_marketplace_favourites_listing
  ON public.marketplace_favourites (listing_id);
CREATE INDEX IF NOT EXISTS idx_marketplace_favourites_user_created
  ON public.marketplace_favourites (user_id, created_at DESC);

ALTER TABLE public.marketplace_favourites ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS marketplace_favourites_own_select ON public.marketplace_favourites;
CREATE POLICY marketplace_favourites_own_select ON public.marketplace_favourites
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- 4. Conversations: listing chats (trip_id nullable, listing_id, type 'listing')
-- ---------------------------------------------------------------------------
ALTER TABLE public.conversations
  ALTER COLUMN trip_id DROP NOT NULL;

ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS listing_id UUID
  REFERENCES public.marketplace_listings(id) ON DELETE CASCADE;

-- Drop the inline (auto-named) type CHECK from 009 regardless of its generated name.
DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN
    SELECT con.conname
    FROM pg_constraint con
    WHERE con.conrelid = 'public.conversations'::regclass
      AND con.contype = 'c'
      AND con.conname <> 'conversations_private_member_ck'
      AND pg_get_constraintdef(con.oid) ILIKE '%''group''%'
      AND pg_get_constraintdef(con.oid) ILIKE '%''private''%'
  LOOP
    EXECUTE format('ALTER TABLE public.conversations DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE public.conversations DROP CONSTRAINT IF EXISTS conversations_type_check;
ALTER TABLE public.conversations
  ADD CONSTRAINT conversations_type_check
  CHECK (type IN ('group', 'private', 'listing'));

ALTER TABLE public.conversations DROP CONSTRAINT IF EXISTS conversations_private_member_ck;
ALTER TABLE public.conversations
  ADD CONSTRAINT conversations_private_member_ck CHECK (
    (type = 'group'
      AND trip_id IS NOT NULL
      AND listing_id IS NULL
      AND private_member_id IS NULL)
    OR (type = 'private'
      AND trip_id IS NOT NULL
      AND listing_id IS NULL
      AND private_member_id IS NOT NULL)
    OR (type = 'listing'
      AND trip_id IS NULL
      AND listing_id IS NOT NULL
      AND private_member_id IS NOT NULL)
  );

-- One listing conversation per (listing, buyer). private_member_id = buyer.
CREATE UNIQUE INDEX IF NOT EXISTS idx_conversations_one_listing_per_buyer
  ON public.conversations (listing_id, private_member_id)
  WHERE type = 'listing';

CREATE INDEX IF NOT EXISTS idx_conversations_listing
  ON public.conversations (listing_id)
  WHERE listing_id IS NOT NULL;

-- Rollback guidance (manual):
-- DELETE listing conversations first; then restore conversations_type_check ('group','private'),
-- conversations_private_member_ck (original), SET NOT NULL trip_id, DROP COLUMN listing_id;
-- DROP TABLE marketplace_favourites; UPDATE sold listings to archived and restore status check;
-- ALTER marketplace_listings DROP COLUMN condition, location_text, show_contact_phone, contact_phone.
