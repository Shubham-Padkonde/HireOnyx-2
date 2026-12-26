-- Incremental upgrade from the saved-jobs release. Verify the project and
-- recovery point, then run as the owner before starting the new API.
-- Existing applications, accounts and their grants are left untouched.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';
SET LOCAL search_path = pg_catalog, public, pg_temp;

DO $preflight$
BEGIN
  IF to_regclass('public.saved_jobs') IS NULL
     OR to_regclass('public.signup_challenges') IS NULL
     OR to_regclass('public.application_notices') IS NULL
     OR to_regclass('public.resume_objects') IS NULL
     OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname='hireonyx_runtime' AND NOT rolcanlogin)
     OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname='hireonyx_api' AND rolcanlogin)
  THEN
    RAISE EXCEPTION 'Expected the existing HireOnyx saved-jobs schema and roles';
  END IF;
  IF NOT pg_has_role('hireonyx_api','hireonyx_runtime','USAGE')
     OR EXISTS (
       SELECT FROM pg_roles WHERE rolname IN ('hireonyx_runtime','hireonyx_api')
         AND (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls
              OR has_schema_privilege(oid,'public','CREATE'))
     )
  THEN
    RAISE EXCEPTION 'Check restricted HireOnyx runtime roles';
  END IF;
END $preflight$;

CREATE TABLE IF NOT EXISTS public.write_receipts (
  request_key bytea PRIMARY KEY CHECK (octet_length(request_key) = 32),
  fingerprint bytea NOT NULL CHECK (octet_length(fingerprint) = 32),
  result_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_receipts_age ON public.write_receipts(created_at);

-- A pre-existing object with this name must match the expected storage.
-- Do not grant access to an unrelated table or trust a colliding index.
DO $verify$
DECLARE
  receipts regclass := 'public.write_receipts'::regclass;
  role_name text;
BEGIN
  IF NOT EXISTS (SELECT FROM pg_class WHERE oid=receipts AND relkind='r' AND NOT relrowsecurity)
     OR (SELECT count(*) FROM pg_attribute WHERE attrelid=receipts AND attnum>0 AND NOT attisdropped) <> 4
     OR EXISTS (
       SELECT FROM (VALUES ('request_key','bytea'), ('fingerprint','bytea'),
                           ('result_id','uuid'), ('created_at','timestamptz')) cols(name, kind)
       WHERE NOT EXISTS (
         SELECT FROM pg_attribute WHERE attrelid=receipts AND attname=cols.name
           AND atttypid=cols.kind::regtype AND attnotnull AND NOT attisdropped
       )
     )
     OR NOT EXISTS (
       SELECT FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid=d.adrelid AND a.attnum=d.adnum
       WHERE d.adrelid=receipts AND a.attname='created_at' AND pg_get_expr(d.adbin,d.adrelid)='now()'
     )
     OR (SELECT count(DISTINCT pg_get_expr(conbin,conrelid)) FROM pg_constraint
         WHERE conrelid=receipts AND contype='c' AND convalidated
           AND pg_get_expr(conbin,conrelid) IN (
             '(octet_length(request_key) = 32)', '(octet_length(fingerprint) = 32)')) <> 2
     OR NOT EXISTS (
       SELECT FROM pg_index WHERE indrelid=receipts AND indisprimary AND indisvalid AND indisready
         AND indnkeyatts=1 AND pg_get_indexdef(indexrelid,1,true)='request_key'
     )
     OR NOT EXISTS (
       SELECT FROM pg_index WHERE indrelid=receipts AND indexrelid='public.idx_receipts_age'::regclass
         AND indisvalid AND indisready AND NOT indisunique AND indpred IS NULL
         AND indnkeyatts=1 AND pg_get_indexdef(indexrelid,1,true)='created_at'
     )
  THEN
    RAISE EXCEPTION 'Check write receipt schema and indexes';
  END IF;

  FOREACH role_name IN ARRAY ARRAY['hireonyx_runtime','hireonyx_api'] LOOP
    IF has_any_column_privilege(role_name,receipts,'UPDATE')
       OR has_column_privilege(role_name,receipts,'created_at','INSERT')
       OR has_table_privilege(role_name,receipts,'TRUNCATE,TRIGGER,REFERENCES')
    THEN
      RAISE EXCEPTION 'Check write receipt runtime permissions';
    END IF;
  END LOOP;
END $verify$;

GRANT SELECT, DELETE, INSERT (request_key, fingerprint, result_id)
  ON public.write_receipts TO hireonyx_runtime;
COMMIT;
