# Database migrations

## Policy

- Additive only against the live Supabase project
- No destructive drops of existing public data (project was empty at first apply)
- Each file is tracked in `public.schema_migrations`
- Runner: `npm run migrate` from `backend/`

## 001_initial_schema.sql

Creates:

- membership_levels, roles, permissions, role_permissions, user_roles
- member_profiles (FK → auth.users), vehicles, social_links, emergency_contacts
- notification_preferences, notifications
- trips, trip_registrations (unique trip+user), trip_attendance (unique trip+user)
- rating_criteria, trip_ratings, trip_rating_scores
- membership_upgrade_requests (blocks self-review via CHECK), membership_history
- trip_media, member_media, hero_slides, gallery_items
- sponsors, events, announcements, documents, app_settings, audit_logs
- Trigger `sync_completed_trips` on attendance
- RLS enabled on all public tables + selective authenticated SELECT policies
- Storage buckets: avatars, vehicles, trips, gallery, sponsors, documents

## 002_seed_defaults.sql

Seeds:

- Membership: Junior / Intermediate / Advanced
- Roles: member, pre_marshall, marshall, admin, super_admin
- Granular permissions + role_permissions map
- Rating criteria: Driving, Safety, Teamwork, Preparedness (editable)
- Documents: protocols, safety-briefing, brochure, terms, privacy
- App settings including `registration_requires_approval=true`

## 008_device_tokens_and_push.sql

Adds:

- `device_tokens` (FCM token registry per user/device)
- `notifications.idempotency_key` + `notifications.push_status`
- `notification_preferences.registrations` + `ratings`
- RLS SELECT policy `device_tokens_own`

## 010_vehicle_readiness.sql

Adds:

- `vehicle_readiness_requirements` catalog (stable `code`, editable `label`)
- `trip_registration_readiness_items` per-registration snapshots (`selected`, `label_snapshot`)
- Seeds 7 standard optional pre-trip vehicle checks (join allows 0–N selections)

## 015_trip_convoy_positions.sql

Adds:

- `trip_convoy_positions` (leader / support / driver lineup per trip)
- Unique member per trip, one leader, at most one support, unique driver positions
- Backfill from organizer + registered participants (skips trips that already have convoy rows)

## 016_attendance_punctuality.sql

Adds:

- `trip_attendance.attendance_status` (`early` | `on_time` | `late` | `absent` | `excused`)
- Trigger syncing `attended` from status (excused/absent → false for completed_trips)
- Backfill: true → `on_time`, false → `absent`
- `trip_attendance_history` correction audit trail

## 022_account_deletion_requests.sql

Adds:

- `account_deletion_requests` for the public `/delete-account` email-verified flow
- Hashed verification tokens, expiry, and status lifecycle (`pending_verification` → `completed` / `failed` / …)
- RLS enabled (API uses service DB role)

## 023_marshall_specializations.sql

Adds:

- `marshall_specializations` catalog (Oman, Saudi, Mountain, Camping, Desert, Professor, Explorer)
- `marshall_specialization_assignments` many-to-many join (Admin-managed)
- Does not alter club roles, permissions, or promotion rules

## 024_trip_category_assignments.sql

Adds:

- `trip_categories` catalog (6 official Keepers trip categories with stable `code`)
- `trip_category_assignments` many-to-many join
- Remaps legacy `Camping Drives` → `Campings`, `Trips & Events` → `Events`
- Backfills assignments from denormalized `trips.category`
- Keeps `trips.category` as primary/display label for compatibility

## 025_academy.sql

Adds:

- `academy_manuals`, `academy_lessons`, `academy_member_progress` (unique user+lesson)
- Permissions `academy.read` (all club roles) and `academy.manage` (admin / super_admin)
- RLS policies for published content + own progress
- Curriculum rows for Vol. 01 are upserted on first Academy API access (`academyService.bootstrapCurriculum`)

## Verify

```bash
npm run inspect-db
```
