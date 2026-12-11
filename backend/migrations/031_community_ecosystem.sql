-- 031_community_ecosystem.sql
-- P4 Vision 2030 Phase 3 — Community Ecosystem.
-- Additive. Depends on schema from prior migrations (incl. 019 achievements, 025 academy, 030 P3).
-- Do NOT apply remotely without explicit staging/production approval.

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------
INSERT INTO public.permissions (code, name, description) VALUES
  ('community.read', 'Read community', 'View community feed and posts'),
  ('community.post', 'Create community posts', 'Create and manage own community posts'),
  ('community.moderate', 'Moderate community', 'Review reports and moderate community content'),
  ('passport.read', 'Read passport', 'View adventure passport'),
  ('passport.manage', 'Manage passport stamps', 'Admin issue/revoke passport stamps'),
  ('rewards.read', 'Read rewards', 'View rewards catalogue and own ledger'),
  ('rewards.manage', 'Manage rewards', 'Admin rewards catalogue and fulfillment'),
  ('marketplace.read', 'Read marketplace', 'Browse marketplace listings'),
  ('marketplace.sell', 'Sell on marketplace', 'Create and manage own listings'),
  ('marketplace.manage', 'Manage marketplace', 'Admin marketplace moderation and orders')
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM public.roles r
CROSS JOIN public.permissions p
WHERE r.code IN ('member', 'pre_marshall', 'marshall', 'admin', 'super_admin')
  AND p.code IN (
    'community.read', 'community.post', 'passport.read',
    'rewards.read', 'marketplace.read', 'marketplace.sell'
  )
ON CONFLICT DO NOTHING;

INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM public.roles r
CROSS JOIN public.permissions p
WHERE r.code IN ('admin', 'super_admin')
  AND p.code IN (
    'community.moderate', 'passport.manage', 'rewards.manage', 'marketplace.manage'
  )
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------------
-- Community feed
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.community_posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id UUID NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  post_type TEXT NOT NULL DEFAULT 'story'
    CHECK (post_type IN (
      'story', 'adventure', 'photo', 'video', 'academy', 'passport', 'announcement', 'trip_share'
    )),
  body TEXT NOT NULL DEFAULT '',
  category TEXT,
  trip_id UUID REFERENCES public.trips(id) ON DELETE SET NULL,
  adventure_route_id UUID REFERENCES public.adventure_routes(id) ON DELETE SET NULL,
  vehicle_id UUID REFERENCES public.vehicles(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'published'
    CHECK (status IN ('draft', 'published', 'hidden', 'removed')),
  like_count INT NOT NULL DEFAULT 0 CHECK (like_count >= 0),
  comment_count INT NOT NULL DEFAULT 0 CHECK (comment_count >= 0),
  bookmark_count INT NOT NULL DEFAULT 0 CHECK (bookmark_count >= 0),
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  CONSTRAINT community_posts_body_len CHECK (char_length(body) <= 8000)
);

CREATE INDEX IF NOT EXISTS idx_community_posts_feed
  ON public.community_posts (status, published_at DESC, id DESC)
  WHERE deleted_at IS NULL AND status = 'published';
CREATE INDEX IF NOT EXISTS idx_community_posts_author
  ON public.community_posts (author_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.community_post_media (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id UUID NOT NULL REFERENCES public.community_posts(id) ON DELETE CASCADE,
  media_url TEXT NOT NULL,
  media_type TEXT NOT NULL DEFAULT 'image'
    CHECK (media_type IN ('image', 'video')),
  thumb_url TEXT,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_community_post_media_post
  ON public.community_post_media (post_id, sort_order);

CREATE TABLE IF NOT EXISTS public.community_reactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id UUID NOT NULL REFERENCES public.community_posts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  reaction TEXT NOT NULL DEFAULT 'like'
    CHECK (reaction IN ('like', 'fire', 'support')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (post_id, user_id, reaction)
);

CREATE INDEX IF NOT EXISTS idx_community_reactions_post
  ON public.community_reactions (post_id);

CREATE TABLE IF NOT EXISTS public.community_comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id UUID NOT NULL REFERENCES public.community_posts(id) ON DELETE CASCADE,
  author_id UUID NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  parent_id UUID REFERENCES public.community_comments(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'visible'
    CHECK (status IN ('visible', 'hidden', 'removed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  CONSTRAINT community_comments_body_len CHECK (char_length(body) BETWEEN 1 AND 4000)
);

CREATE INDEX IF NOT EXISTS idx_community_comments_post
  ON public.community_comments (post_id, created_at ASC)
  WHERE deleted_at IS NULL AND status = 'visible';

CREATE TABLE IF NOT EXISTS public.community_bookmarks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id UUID NOT NULL REFERENCES public.community_posts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.member_follows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  follower_id UUID NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  following_id UUID NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (follower_id, following_id),
  CONSTRAINT member_follows_no_self CHECK (follower_id <> following_id)
);

CREATE INDEX IF NOT EXISTS idx_member_follows_follower
  ON public.member_follows (follower_id);
CREATE INDEX IF NOT EXISTS idx_member_follows_following
  ON public.member_follows (following_id);

CREATE TABLE IF NOT EXISTS public.content_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id UUID NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL
    CHECK (target_type IN ('post', 'comment', 'profile', 'media', 'listing')),
  target_id UUID NOT NULL,
  reason TEXT NOT NULL
    CHECK (reason IN ('spam', 'harassment', 'inappropriate', 'misinformation', 'other')),
  details TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'under_review', 'action_taken', 'rejected', 'closed')),
  reviewed_by UUID REFERENCES public.member_profiles(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  resolution_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_content_reports_status
  ON public.content_reports (status, created_at DESC);

-- ---------------------------------------------------------------------------
-- Adventure Passport (stamps separate from 019 progression achievements)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.passport_stamp_definitions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT,
  category TEXT NOT NULL DEFAULT 'adventure'
    CHECK (category IN (
      'adventure', 'terrain', 'academy', 'community', 'event', 'milestone', 'special'
    )),
  icon_key TEXT NOT NULL DEFAULT 'stamp',
  issuing_rule TEXT NOT NULL DEFAULT 'manual',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  display_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.member_passport_stamps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  stamp_definition_id UUID NOT NULL REFERENCES public.passport_stamp_definitions(id) ON DELETE RESTRICT,
  source_type TEXT NOT NULL,
  source_id UUID,
  verification_status TEXT NOT NULL DEFAULT 'system'
    CHECK (verification_status IN ('system', 'admin', 'unverified')),
  issued_by UUID REFERENCES public.member_profiles(id) ON DELETE SET NULL,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT member_passport_stamps_idempotent UNIQUE (user_id, stamp_definition_id, source_type, source_id)
);

CREATE INDEX IF NOT EXISTS idx_member_passport_stamps_user
  ON public.member_passport_stamps (user_id, issued_at DESC);

CREATE TABLE IF NOT EXISTS public.passport_privacy (
  user_id UUID PRIMARY KEY REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  public_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  share_token TEXT UNIQUE,
  share_token_revoked_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.passport_stamp_definitions (code, name, description, category, issuing_rule, display_order)
VALUES
  ('first_adventure', 'First Adventure', 'Completed your first Keepers adventure.', 'adventure', 'trip_completed', 10),
  ('desert_explorer', 'Desert Explorer', 'Completed a desert adventure.', 'terrain', 'trip_category', 20),
  ('mountain_explorer', 'Mountain Explorer', 'Completed a mountain adventure.', 'terrain', 'trip_category', 30),
  ('academy_graduate', 'Academy Graduate', 'Completed an Academy manual.', 'academy', 'academy_manual_complete', 40),
  ('community_contributor', 'Community Contributor', 'Published a community post.', 'community', 'community_post', 50),
  ('true_keeper', 'True Keeper', 'Reached Advanced driving progression.', 'milestone', 'manual', 90)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Academy assessments & certificates (extends 025)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.academy_assessments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  manual_id UUID NOT NULL REFERENCES public.academy_manuals(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  passing_score INT NOT NULL DEFAULT 70 CHECK (passing_score BETWEEN 0 AND 100),
  max_attempts INT NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 50),
  is_published BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (manual_id)
);

CREATE TABLE IF NOT EXISTS public.academy_questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id UUID NOT NULL REFERENCES public.academy_assessments(id) ON DELETE CASCADE,
  prompt TEXT NOT NULL,
  question_type TEXT NOT NULL DEFAULT 'single'
    CHECK (question_type IN ('single', 'multi', 'true_false')),
  options_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  correct_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  points INT NOT NULL DEFAULT 1 CHECK (points > 0),
  display_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.academy_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id UUID NOT NULL REFERENCES public.academy_assessments(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  answers_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  score INT NOT NULL DEFAULT 0,
  passed BOOLEAN NOT NULL DEFAULT FALSE,
  attempt_number INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_academy_attempts_user
  ON public.academy_attempts (user_id, assessment_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.academy_certificates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  manual_id UUID NOT NULL REFERENCES public.academy_manuals(id) ON DELETE CASCADE,
  assessment_id UUID REFERENCES public.academy_assessments(id) ON DELETE SET NULL,
  attempt_id UUID REFERENCES public.academy_attempts(id) ON DELETE SET NULL,
  certificate_code TEXT NOT NULL UNIQUE,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, manual_id)
);

-- ---------------------------------------------------------------------------
-- Rewards & loyalty ledger
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.reward_definitions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT,
  category TEXT NOT NULL DEFAULT 'merchandise',
  points_cost INT NOT NULL DEFAULT 0 CHECK (points_cost >= 0),
  inventory INT,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('draft', 'active', 'retired')),
  terms TEXT,
  expires_at TIMESTAMPTZ,
  created_by UUID REFERENCES public.member_profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.loyalty_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  entry_type TEXT NOT NULL
    CHECK (entry_type IN ('earn', 'redeem', 'adjust')),
  points INT NOT NULL,
  balance_after INT NOT NULL,
  source_type TEXT NOT NULL,
  source_id UUID,
  idempotency_key TEXT,
  reason TEXT,
  created_by UUID REFERENCES public.member_profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT loyalty_ledger_idempotent UNIQUE (user_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_loyalty_ledger_user
  ON public.loyalty_ledger (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.reward_redemptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  reward_id UUID NOT NULL REFERENCES public.reward_definitions(id) ON DELETE RESTRICT,
  points_spent INT NOT NULL CHECK (points_spent >= 0),
  status TEXT NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested', 'approved', 'fulfilled', 'rejected', 'cancelled')),
  ledger_id UUID REFERENCES public.loyalty_ledger(id) ON DELETE SET NULL,
  admin_notes TEXT,
  fulfilled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_reward_redemptions_status
  ON public.reward_redemptions (status, created_at DESC);

-- ---------------------------------------------------------------------------
-- Marketplace
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.marketplace_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  display_order INT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.marketplace_categories (slug, name, display_order) VALUES
  ('jeep-accessories', 'Jeep accessories', 10),
  ('tires-wheels', 'Tires and wheels', 20),
  ('suspension', 'Suspension', 30),
  ('camping', 'Camping equipment', 40),
  ('recovery', 'Recovery equipment', 50),
  ('clothing', 'Outdoor clothing', 60),
  ('kayaks', 'Kayaks', 70),
  ('used-parts', 'Used vehicle parts', 80),
  ('merchandise', 'Keepers merchandise', 90),
  ('services', 'Adventure services', 100)
ON CONFLICT (slug) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.marketplace_listings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id UUID NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  category_id UUID REFERENCES public.marketplace_categories(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT,
  listing_type TEXT NOT NULL DEFAULT 'product'
    CHECK (listing_type IN ('product', 'service')),
  price_cents INT NOT NULL CHECK (price_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'AED',
  inventory INT NOT NULL DEFAULT 1 CHECK (inventory >= 0),
  images_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'pending_review', 'published', 'rejected', 'archived')),
  is_featured BOOLEAN NOT NULL DEFAULT FALSE,
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_marketplace_listings_published
  ON public.marketplace_listings (status, published_at DESC)
  WHERE deleted_at IS NULL AND status = 'published';

CREATE TABLE IF NOT EXISTS public.marketplace_cart_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  listing_id UUID NOT NULL REFERENCES public.marketplace_listings(id) ON DELETE CASCADE,
  quantity INT NOT NULL DEFAULT 1 CHECK (quantity > 0 AND quantity <= 99),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, listing_id)
);

CREATE TABLE IF NOT EXISTS public.marketplace_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  buyer_id UUID NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending_payment'
    CHECK (status IN (
      'pending_payment', 'paid', 'fulfilled', 'cancelled', 'refunded', 'payment_failed'
    )),
  currency TEXT NOT NULL DEFAULT 'AED',
  subtotal_cents INT NOT NULL CHECK (subtotal_cents >= 0),
  total_cents INT NOT NULL CHECK (total_cents >= 0),
  snapshot_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.marketplace_order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.marketplace_orders(id) ON DELETE CASCADE,
  listing_id UUID REFERENCES public.marketplace_listings(id) ON DELETE SET NULL,
  title_snapshot TEXT NOT NULL,
  unit_price_cents INT NOT NULL CHECK (unit_price_cents >= 0),
  quantity INT NOT NULL CHECK (quantity > 0),
  line_total_cents INT NOT NULL CHECK (line_total_cents >= 0)
);

CREATE TABLE IF NOT EXISTS public.payment_intents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.marketplace_orders(id) ON DELETE CASCADE,
  provider TEXT NOT NULL DEFAULT 'none',
  provider_ref TEXT,
  status TEXT NOT NULL DEFAULT 'requires_configuration'
    CHECK (status IN (
      'requires_configuration', 'created', 'processing', 'succeeded', 'failed', 'cancelled'
    )),
  amount_cents INT NOT NULL CHECK (amount_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'AED',
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------------------------
-- Notification preference columns (additive; safe IF NOT EXISTS pattern)
-- ---------------------------------------------------------------------------
ALTER TABLE public.notification_preferences
  ADD COLUMN IF NOT EXISTS community BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS rewards BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS marketplace BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS academy BOOLEAN NOT NULL DEFAULT TRUE;

-- ---------------------------------------------------------------------------
-- RLS (defense-in-depth)
-- ---------------------------------------------------------------------------
ALTER TABLE public.community_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_bookmarks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_follows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_passport_stamps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.loyalty_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketplace_listings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketplace_orders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS community_posts_published_select ON public.community_posts;
CREATE POLICY community_posts_published_select ON public.community_posts
  FOR SELECT TO authenticated
  USING (deleted_at IS NULL AND status = 'published');

DROP POLICY IF EXISTS loyalty_ledger_own_select ON public.loyalty_ledger;
CREATE POLICY loyalty_ledger_own_select ON public.loyalty_ledger
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS marketplace_listings_published_select ON public.marketplace_listings;
CREATE POLICY marketplace_listings_published_select ON public.marketplace_listings
  FOR SELECT TO authenticated
  USING (deleted_at IS NULL AND status = 'published');

-- Rollback guidance (manual):
-- DROP policies; DROP TABLE payment_intents, marketplace_order_items, marketplace_orders,
-- marketplace_cart_items, marketplace_listings, marketplace_categories,
-- reward_redemptions, loyalty_ledger, reward_definitions,
-- academy_certificates, academy_attempts, academy_questions, academy_assessments,
-- passport_privacy, member_passport_stamps, passport_stamp_definitions,
-- content_reports, member_follows, community_bookmarks, community_comments,
-- community_reactions, community_post_media, community_posts CASCADE;
-- DELETE permissions community.*/passport.*/rewards.*/marketplace.*;
-- ALTER notification_preferences DROP COLUMN community, rewards, marketplace, academy;
