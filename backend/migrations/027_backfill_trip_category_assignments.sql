-- ============================================================================
-- Keepers Adventures — Migration 027: Backfill missing trip category assignments
-- Ensures denormalized trips.category always has a matching join-table row so
-- homepage category filters (Desert Drives, etc.) return the drive.
-- ============================================================================

INSERT INTO public.trip_category_assignments (trip_id, category_id)
SELECT t.id, tc.id
FROM public.trips t
JOIN public.trip_categories tc
  ON tc.name = t.category
 AND tc.is_active = TRUE
WHERE t.deleted_at IS NULL
  AND t.category IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM public.trip_category_assignments a
    WHERE a.trip_id = t.id
      AND a.category_id = tc.id
  )
ON CONFLICT (trip_id, category_id) DO NOTHING;

INSERT INTO public.schema_migrations (id, notes)
VALUES (
  '027_backfill_trip_category_assignments',
  'Backfill trip_category_assignments from trips.category for category discovery'
)
ON CONFLICT (id) DO NOTHING;
