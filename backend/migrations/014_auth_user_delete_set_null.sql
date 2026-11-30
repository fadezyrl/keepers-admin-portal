-- Allow permanent Auth user deletion without wiping club history.
-- Public tables that stamp auth.users ids as "who did this" must SET NULL on delete,
-- not block auth.admin.deleteUser (error: "Database error deleting user").

DO $$
DECLARE
  rec RECORD;
BEGIN
  FOR rec IN
    SELECT
      n.nspname AS schema_name,
      rel.relname AS table_name,
      con.conname AS constraint_name,
      (
        SELECT a.attname
        FROM unnest(con.conkey) WITH ORDINALITY AS cols(attnum, ord)
        JOIN pg_attribute a
          ON a.attrelid = con.conrelid
         AND a.attnum = cols.attnum
        ORDER BY cols.ord
        LIMIT 1
      ) AS column_name
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = rel.relnamespace
    JOIN pg_class ref ON ref.oid = con.confrelid
    JOIN pg_namespace rn ON rn.oid = ref.relnamespace
    WHERE con.contype = 'f'
      AND n.nspname = 'public'
      AND rn.nspname = 'auth'
      AND ref.relname = 'users'
      AND con.confdeltype = 'a' -- NO ACTION / RESTRICT
  LOOP
    EXECUTE format(
      'ALTER TABLE %I.%I DROP CONSTRAINT IF EXISTS %I',
      rec.schema_name,
      rec.table_name,
      rec.constraint_name
    );
    EXECUTE format(
      'ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES auth.users(id) ON DELETE SET NULL',
      rec.schema_name,
      rec.table_name,
      rec.constraint_name,
      rec.column_name
    );
  END LOOP;
END $$;

INSERT INTO public.schema_migrations (id, notes)
VALUES (
  '014_auth_user_delete_set_null',
  'Set ON DELETE SET NULL on public FKs to auth.users so account deletion can remove Auth users'
)
ON CONFLICT (id) DO NOTHING;
