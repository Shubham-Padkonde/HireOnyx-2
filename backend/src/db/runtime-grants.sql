-- Optional grants for a dedicated Postgres database after schema.sql.
-- Use the schema owner for migrations only. Configure DATABASE_URL with a
-- separate, non-owner login. Provision fresh roles using an administrator:
--
--   CREATE ROLE hireonyx_runtime NOLOGIN;
--   CREATE ROLE hireonyx_api NOLOGIN;
--   GRANT hireonyx_runtime TO hireonyx_api;
--
-- Set the password privately with psql (\password hireonyx_api), then enable
-- login with ALTER ROLE hireonyx_api LOGIN when ready for handoff. Check that
-- neither role inherits additional privileges. Give them the same search_path
-- as the migration owner. Only trusted owners may create in the app schema.
-- In a *dedicated* database with older PostgreSQL defaults, the owner may
-- first need to REVOKE CREATE ON SCHEMA public FROM PUBLIC after checking
-- the impact on other users. This script never changes other roles' access.
--
-- Run as the schema owner after installs and upgrades:
--   psql -X --no-password --dbname=service=hireonyx_target -v ON_ERROR_STOP=1 -f src/db/runtime-grants.sql
--
-- A reviewer is a HireOnyx account. Before granting access, configure a unique
-- TOTP seed for the checked UUID in the API's ADMIN_TOTP_SECRETS and enroll
-- the reviewer securely. Never put seeds in SQL, logs or source. Confirm
-- the account and mailbox first. For a dedicated production reviewer use
-- grant-reviewer.sql in a private owner session with psql -X -f. Never run
-- that script as part of a migration or for invited staging accounts.
--
-- To remove review access and invalidate existing sessions:
--
--   BEGIN;
--   DELETE FROM reviewers WHERE user_id = '<checked UUID>';
--   UPDATE users SET session_version = session_version + 1 WHERE id = '<checked UUID>';
--   COMMIT;
--
-- Remove the corresponding TOTP seed from the server configuration as well.
-- The account can still sign in as its original seeker/recruiter role. If
-- compromised, also reset its password to a fresh unknown secret via a new
-- Argon2id hash and recheck past decisions in review_events. Removing a reviewer
-- does not revoke their earlier company or listing decisions.

BEGIN;
DO $$
BEGIN
  -- Match the incremental saved-jobs upgrade. Grants are additive, so
  -- granting only the two IDs below cannot remove an existing broad grant.
  IF has_any_column_privilege('hireonyx_runtime', 'saved_jobs', 'UPDATE')
     OR has_column_privilege('hireonyx_runtime', 'saved_jobs', 'created_at', 'INSERT')
     OR has_table_privilege('hireonyx_runtime', 'saved_jobs', 'TRUNCATE') THEN
    RAISE EXCEPTION 'Check saved job runtime permissions';
  END IF;
  IF has_any_column_privilege('hireonyx_runtime', 'write_receipts', 'UPDATE')
     OR has_column_privilege('hireonyx_runtime', 'write_receipts', 'created_at', 'INSERT')
     OR has_table_privilege('hireonyx_runtime', 'write_receipts', 'TRUNCATE') THEN
    RAISE EXCEPTION 'Check write receipt runtime permissions';
  END IF;
  IF has_schema_privilege('hireonyx_runtime', current_schema(), 'CREATE')
     OR has_any_column_privilege('hireonyx_runtime', 'reviewers', 'INSERT')
     OR has_column_privilege('hireonyx_runtime', 'reviewers', 'user_id', 'UPDATE')
     OR has_table_privilege('hireonyx_runtime', 'reviewers', 'DELETE, TRUNCATE')
     OR has_column_privilege('hireonyx_runtime', 'profiles', 'role', 'UPDATE')
     OR has_column_privilege('hireonyx_runtime', 'profiles', 'email', 'UPDATE')
     OR has_column_privilege('hireonyx_runtime', 'profiles', 'id', 'UPDATE')
     OR has_column_privilege('hireonyx_runtime', 'users', 'id', 'UPDATE')
     OR has_table_privilege('hireonyx_runtime', 'profiles', 'DELETE, TRUNCATE')
     OR has_table_privilege('hireonyx_runtime', 'users', 'DELETE, TRUNCATE')
     OR has_column_privilege('hireonyx_runtime', 'users', 'email', 'UPDATE')
     OR EXISTS (
       SELECT FROM (VALUES ('review_events'), ('account_events'), ('admin_access_events')) AS history(name)
       WHERE has_any_column_privilege('hireonyx_runtime', history.name, 'UPDATE')
          OR has_table_privilege('hireonyx_runtime', history.name, 'DELETE, TRUNCATE')
     ) THEN
    RAISE EXCEPTION 'Use a fresh non-owner role without schema creation, reviewer administration or audit-edit privileges';
  END IF;
  EXECUTE format('GRANT USAGE ON SCHEMA %I TO hireonyx_runtime', current_schema());
END $$;

-- SELECT ... FOR SHARE/UPDATE requires UPDATE on at least one column of
-- each locked relation, even where the API only takes locks.
GRANT SELECT, INSERT, DELETE, UPDATE (challenge_id, code_digest, expires_at, attempts_left, sent_at)
  ON signup_challenges TO hireonyx_runtime;
GRANT SELECT, INSERT, UPDATE (sends) ON signup_email_usage TO hireonyx_runtime;
GRANT SELECT, INSERT (email, password_hash, verified_email),
      UPDATE (session_version, password_hash, login_attempts, login_window_started_at)
  ON users TO hireonyx_runtime;
GRANT SELECT, INSERT (id, full_name, email, role), UPDATE (created_at)
  ON profiles TO hireonyx_runtime;
GRANT SELECT, UPDATE (granted_at)
  ON reviewers TO hireonyx_runtime;
GRANT SELECT, INSERT (recruiter_id, company, position, website, evidence),
      UPDATE (position, website, evidence, verified_email, verified_by, verified_at,
              review_status, review_reason, submitted_at, reviewed_at, revision)
  ON company_memberships TO hireonyx_runtime;
GRANT SELECT, INSERT (title, company, location, type, description, requirements,
                      skills_required, salary_min, salary_max, recruiter_id),
      UPDATE (title, location, type, description, requirements, skills_required, salary_min, salary_max,
              is_active, review_status, review_reason, reviewed_by, reviewed_at, revision)
  ON jobs TO hireonyx_runtime;
GRANT SELECT, INSERT (seeker_id, job_id), DELETE ON saved_jobs TO hireonyx_runtime;
GRANT SELECT, INSERT (job_id, job_revision, seeker_id, category, details), UPDATE (status, reason, reviewed_by, reviewed_at)
  ON job_reports TO hireonyx_runtime;
REVOKE INSERT (resume_text, resume_pdf) ON applications FROM hireonyx_runtime;
GRANT SELECT, DELETE, INSERT (id, application_id, byte_count), UPDATE (phase, due_at, attempts)
  ON resume_objects TO hireonyx_runtime;
GRANT SELECT, DELETE, INSERT (id, job_id, job_revision, seeker_id, cover_letter, resume_object_id), UPDATE (status)
  ON applications TO hireonyx_runtime;
GRANT SELECT, INSERT (reviewer_id, membership_id, job_id, action, mailbox_verified, authority_verified, reason)
  ON review_events TO hireonyx_runtime;
GRANT SELECT, INSERT, UPDATE (calls)
  ON ai_daily_usage TO hireonyx_runtime;
GRANT SELECT, UPDATE (created_at)
  ON public_jobs, approved_jobs TO hireonyx_runtime;
GRANT SELECT, UPDATE (company_verified)
  ON recruitment_links TO hireonyx_runtime;
GRANT EXECUTE ON FUNCTION revoke_recruiter_memberships(uuid, uuid, text, uuid) TO hireonyx_runtime;
GRANT SELECT, INSERT, UPDATE (challenge_id, code_digest, expires_at, attempts_left, sent_at)
  ON email_challenges, password_challenges TO hireonyx_runtime;

GRANT SELECT, INSERT (user_id), UPDATE (last_counter, attempts, window_start, token_digest, login_id, expires_at)
  ON admin_sessions TO hireonyx_runtime;
GRANT UPDATE (disabled_at, account_revision, verified_email) ON users TO hireonyx_runtime;
GRANT SELECT, INSERT (actor_id, user_id, action, reason) ON account_events TO hireonyx_runtime;
GRANT SELECT, INSERT (actor_id, action) ON admin_access_events TO hireonyx_runtime;
GRANT SELECT, INSERT (application_id,kind,status,recipient_digest),
      UPDATE (event_id,status,recipient_digest,created_at,attempts,last_attempt_at,due_at,outcome)
  ON application_notices TO hireonyx_runtime;
GRANT SELECT, DELETE, INSERT (request_key, fingerprint, result_id)
  ON write_receipts TO hireonyx_runtime;
COMMIT;
