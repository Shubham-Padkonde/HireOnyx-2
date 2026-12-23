-- Incremental upgrade for a dedicated HireOnyx installation that already
-- has public signup and restricted runtime grants. Run as the schema owner.
-- An error rolls back the entire upgrade. A retry preserves existing saves.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';
SET LOCAL search_path = pg_catalog, public, pg_temp;

DO $preflight$
BEGIN
  IF to_regclass('public.signup_challenges') IS NULL
     OR to_regclass('public.signup_email_usage') IS NULL
     OR to_regclass('public.resume_objects') IS NULL
     OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname='hireonyx_runtime' AND NOT rolcanlogin)
     OR has_schema_privilege('hireonyx_runtime','public','CREATE')
  THEN
    RAISE EXCEPTION 'Expected an existing HireOnyx database with restricted runtime grants';
  END IF;
END $preflight$;

CREATE TABLE IF NOT EXISTS public.saved_jobs (
  seeker_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  job_id uuid NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (seeker_id, job_id)
);
CREATE INDEX IF NOT EXISTS saved_jobs_job_id ON public.saved_jobs(job_id);
GRANT SELECT, INSERT (seeker_id, job_id), DELETE ON public.saved_jobs TO hireonyx_runtime;

DO $verify$
BEGIN
  IF has_any_column_privilege('hireonyx_runtime','public.saved_jobs','UPDATE')
     OR has_column_privilege('hireonyx_runtime','public.saved_jobs','created_at','INSERT')
     OR has_table_privilege('hireonyx_runtime','public.saved_jobs','TRUNCATE')
     OR NOT EXISTS (
       SELECT FROM pg_index WHERE indrelid='public.saved_jobs'::regclass
         AND indisprimary AND indisvalid AND pg_get_indexdef(indexrelid,1,true)='seeker_id'
         AND pg_get_indexdef(indexrelid,2,true)='job_id' AND indnkeyatts=2
     )
     OR NOT EXISTS (
       SELECT FROM pg_index WHERE indrelid='public.saved_jobs'::regclass
         AND indexrelid='public.saved_jobs_job_id'::regclass AND indisvalid AND indisready
         AND pg_get_indexdef(indexrelid,1,true)='job_id'
     )
  THEN
    RAISE EXCEPTION 'Check saved job indexes and runtime permissions';
  END IF;
END $verify$;
COMMIT;
