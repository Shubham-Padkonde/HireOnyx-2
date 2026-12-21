-- Optional grants for a dedicated Postgres database after schema.sql.
-- Use the schema owner for migrations only. Configure DATABASE_URL with a
-- separate, non-owner login. Provision fresh roles using an administrator:
--
--   CREATE ROLE hireonyx_runtime NOLOGIN;
--   CREATE ROLE hireonyx_api LOGIN;
--   GRANT hireonyx_runtime TO hireonyx_api;
--
-- Set the login password securely (psql: \password hireonyx_api). Check that
-- neither role inherits additional privileges. Give them the same search_path
-- as the migration owner. Only trusted owners may create in the app schema.
-- In a *dedicated* database with older PostgreSQL defaults, the owner may
-- first need to REVOKE CREATE ON SCHEMA public FROM PUBLIC after checking
-- the impact on other users. This script never changes other roles' access.
--
-- Run as the schema owner after installs and upgrades:
--   psql "$ADMIN_DATABASE_URL" -v ON_ERROR_STOP=1 -f src/db/runtime-grants.sql
--
-- A reviewer is a HireOnyx account, not a database login. Independently verify
-- the account and mailbox first. As owner, substitute the checked account UUID
-- and email in this transaction. Confirm that one account was matched.
--
--   BEGIN;
--   WITH account AS (
--     UPDATE users SET session_version = session_version + 1
--     WHERE id = '<checked UUID>' AND email = '<checked email>' RETURNING id
--   )
--   INSERT INTO reviewers (user_id) SELECT id FROM account;
--   COMMIT;
--
-- To remove review access and invalidate existing sessions:
--
--   BEGIN;
--   DELETE FROM reviewers WHERE user_id = '<checked UUID>';
--   UPDATE users SET session_version = session_version + 1 WHERE id = '<checked UUID>';
--   COMMIT;
--
-- The account can still sign in as its original seeker/recruiter role. If
-- compromised, also reset its password to a fresh unknown secret via a new
-- bcrypt hash and recheck past decisions in review_events. Removing a reviewer
-- does not revoke their earlier company or listing decisions.

BEGIN;
DO $$
BEGIN
  IF has_schema_privilege('hireonyx_runtime', current_schema(), 'CREATE')
     OR has_any_column_privilege('hireonyx_runtime', 'reviewers', 'INSERT')
     OR has_column_privilege('hireonyx_runtime', 'reviewers', 'user_id', 'UPDATE')
     OR has_table_privilege('hireonyx_runtime', 'reviewers', 'DELETE, TRUNCATE')
     OR has_any_column_privilege('hireonyx_runtime', 'review_events', 'UPDATE')
     OR has_table_privilege('hireonyx_runtime', 'review_events', 'DELETE, TRUNCATE') THEN
    RAISE EXCEPTION 'Use a fresh non-owner role without schema creation, reviewer administration or audit-edit privileges';
  END IF;
  EXECUTE format('GRANT USAGE ON SCHEMA %I TO hireonyx_runtime', current_schema());
END $$;

-- SELECT ... FOR SHARE/UPDATE requires UPDATE on at least one column of
-- each locked relation, even where the API only takes locks.
GRANT SELECT, INSERT (email, password_hash), UPDATE (session_version)
  ON users TO hireonyx_runtime;
GRANT SELECT, INSERT (id, full_name, email, role), UPDATE (created_at)
  ON profiles TO hireonyx_runtime;
GRANT SELECT, UPDATE (granted_at)
  ON reviewers TO hireonyx_runtime;
GRANT SELECT, INSERT (recruiter_id, company), UPDATE (verified_email, verified_by, verified_at)
  ON company_memberships TO hireonyx_runtime;
GRANT SELECT, INSERT (title, company, location, type, description, requirements,
                      skills_required, salary_min, salary_max, recruiter_id),
      UPDATE (is_active, review_status, reviewed_by, reviewed_at)
  ON jobs TO hireonyx_runtime;
GRANT SELECT, INSERT (job_id, seeker_id, cover_letter, resume_text), UPDATE (status)
  ON applications TO hireonyx_runtime;
GRANT INSERT (reviewer_id, membership_id, job_id, action, mailbox_verified, authority_verified)
  ON review_events TO hireonyx_runtime;
GRANT SELECT, INSERT, UPDATE (calls)
  ON ai_daily_usage TO hireonyx_runtime;
GRANT SELECT, UPDATE (created_at)
  ON public_jobs, approved_jobs TO hireonyx_runtime;
GRANT SELECT, UPDATE (company_verified)
  ON recruitment_links TO hireonyx_runtime;
COMMIT;
