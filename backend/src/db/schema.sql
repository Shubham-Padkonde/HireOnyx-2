-- PostgreSQL 14+. Authoritative schema for both new databases and upgrades
-- from the Node/pg schema. Back up first, stop the old API and run as owner:
-- psql -X --no-password --dbname=service=hireonyx_target -v ON_ERROR_STOP=1 -f src/db/schema.sql
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'profiles')
     AND NOT EXISTS (SELECT FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'users') THEN
    RAISE EXCEPTION 'Expected the Node/pg schema. Legacy Supabase databases require a separate migration.';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS users (
  id            uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  email         text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  created_at    timestamptz DEFAULT now()
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS session_version integer NOT NULL DEFAULT 0;

ALTER TABLE users ADD COLUMN IF NOT EXISTS verified_email text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS disabled_at timestamptz;

-- Shared across API processes. No IP addresses or additional identifiers.
ALTER TABLE users ADD COLUMN IF NOT EXISTS login_attempts smallint NOT NULL DEFAULT 0
  CHECK (login_attempts BETWEEN 0 AND 10);
ALTER TABLE users ADD COLUMN IF NOT EXISTS login_window_started_at timestamptz;

-- No permanent account, email, name or password before proof of ownership.
-- Retain a keyed mailbox reference for the rolling one-hour resend quota.
CREATE TABLE IF NOT EXISTS signup_challenges (
  mailbox_digest bytea PRIMARY KEY CHECK (octet_length(mailbox_digest) = 32),
  challenge_id uuid NOT NULL,
  code_digest bytea CHECK (octet_length(code_digest) = 32),
  expires_at timestamptz NOT NULL,
  attempts_left integer NOT NULL CHECK (attempts_left BETWEEN 0 AND 5),
  sent_at timestamptz[] NOT NULL CHECK (cardinality(sent_at) BETWEEN 1 AND 5)
);
CREATE INDEX IF NOT EXISTS signup_challenges_cleanup ON signup_challenges ((sent_at[1]));
CREATE TABLE IF NOT EXISTS signup_email_usage (
  day date PRIMARY KEY,
  sends integer NOT NULL CHECK (sends > 0)
);

-- One live work-email challenge per account. Keep only a keyed digest and
-- up to five send times for a rolling one-hour limit across API replicas.
CREATE TABLE IF NOT EXISTS email_challenges (
  user_id          uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  challenge_id     uuid NOT NULL,
  code_digest      bytea CHECK (octet_length(code_digest) = 32),
  expires_at       timestamptz NOT NULL,
  attempts_left    integer NOT NULL CHECK (attempts_left BETWEEN 0 AND 5),
  sent_at          timestamptz[] NOT NULL CHECK (cardinality(sent_at) BETWEEN 1 AND 5)
);

-- Recovery is a separate purpose. A verification request must never
-- invalidate a recovery code, reuse it or share its attempt counter.
CREATE TABLE IF NOT EXISTS password_challenges (
  user_id          uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  challenge_id     uuid NOT NULL,
  code_digest      bytea CHECK (octet_length(code_digest) = 32),
  expires_at       timestamptz NOT NULL,
  attempts_left    integer NOT NULL CHECK (attempts_left BETWEEN 0 AND 5),
  sent_at          timestamptz[] NOT NULL CHECK (cardinality(sent_at) BETWEEN 1 AND 5)
);

-- Never silently merge existing identities or let a case-insensitive lookup
-- choose an arbitrary account when upgrading a previously case-sensitive DB.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM users GROUP BY lower(btrim(email)) HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'Conflicting account emails after trimming and lowercasing. Resolve ownership before retrying.';
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS users_normalized_email ON users (lower(btrim(email)));

CREATE TABLE IF NOT EXISTS profiles (
  id            uuid REFERENCES users(id) ON DELETE CASCADE PRIMARY KEY,
  full_name     text NOT NULL,
  email         text NOT NULL,
  role          text NOT NULL CHECK (role IN ('seeker', 'recruiter')),
  avatar_url    text,
  bio           text,
  skills        text[] DEFAULT '{}',
  location      text,
  company_name  text,
  created_at    timestamptz DEFAULT now()
);

-- Provision out of band only. See runtime-grants.sql for restricted API grants.
CREATE TABLE IF NOT EXISTS reviewers (
  user_id      uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  granted_at   timestamptz NOT NULL DEFAULT now()
);

-- Elevated admin sessions are short-lived and distinct from normal sign-in.
-- The runtime cannot grant reviewer access. TOTP seeds live outside PostgreSQL.
ALTER TABLE users ADD COLUMN IF NOT EXISTS account_revision integer NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS admin_sessions (
  user_id uuid PRIMARY KEY REFERENCES reviewers(user_id) ON DELETE CASCADE,
  last_counter bigint NOT NULL DEFAULT -1,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  window_start timestamptz NOT NULL DEFAULT now(),
  token_digest text,
  login_id uuid,
  expires_at timestamptz
);
CREATE TABLE IF NOT EXISTS account_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id uuid NOT NULL,
  user_id uuid NOT NULL CHECK (user_id <> actor_id),
  action text NOT NULL CHECK (action IN ('disabled','enabled')),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 10 AND 500),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS admin_access_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('unlocked','locked','login_failed','rate_limited')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS company_memberships (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recruiter_id    uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  company         text NOT NULL,
  verified_email  text,
  verified_by     uuid CHECK (verified_by <> recruiter_id),
  verified_at     timestamptz,
  UNIQUE (recruiter_id, company),
  CHECK (num_nonnulls(verified_email, verified_by, verified_at) IN (0, 3))
);

CREATE TABLE IF NOT EXISTS jobs (
  id              uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  title           text NOT NULL,
  company         text NOT NULL,
  location        text NOT NULL,
  type            text NOT NULL CHECK (type IN ('full-time', 'part-time', 'remote', 'internship', 'contract')),
  description     text NOT NULL,
  requirements    text NOT NULL,
  skills_required text[] DEFAULT '{}',
  salary_min      integer,
  salary_max      integer,
  recruiter_id    uuid REFERENCES profiles(id) ON DELETE CASCADE NOT NULL,
  is_active       boolean DEFAULT true,
  created_at      timestamptz DEFAULT now()
);

-- The old pause switch says nothing about review. Existing jobs also start
-- pending, and every distinct owner/company pair initially needs verification.
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS review_status text NOT NULL DEFAULT 'pending'
  CHECK (review_status IN ('pending', 'approved', 'rejected'));
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS reviewed_by uuid CHECK (reviewed_by <> recruiter_id);
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;
ALTER TABLE jobs DROP CONSTRAINT IF EXISTS jobs_review_status_check;
ALTER TABLE jobs ADD CONSTRAINT jobs_review_status_check
  CHECK (review_status IN ('pending', 'approved', 'rejected', 'revoked'));
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS review_reason text;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1;
UPDATE jobs SET is_active = false WHERE is_active IS NULL;
ALTER TABLE jobs ALTER COLUMN is_active SET NOT NULL;

INSERT INTO company_memberships (recruiter_id, company)
SELECT DISTINCT recruiter_id, company FROM jobs ON CONFLICT DO NOTHING;

ALTER TABLE company_memberships ADD COLUMN IF NOT EXISTS position text;
ALTER TABLE company_memberships ADD COLUMN IF NOT EXISTS website text;
ALTER TABLE company_memberships ADD COLUMN IF NOT EXISTS evidence text;
ALTER TABLE company_memberships ADD COLUMN IF NOT EXISTS review_status text NOT NULL DEFAULT 'pending'
  CHECK (review_status IN ('pending', 'approved', 'rejected', 'revoked'));
ALTER TABLE company_memberships ADD COLUMN IF NOT EXISTS review_reason text;
ALTER TABLE company_memberships ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;
ALTER TABLE company_memberships ADD COLUMN IF NOT EXISTS submitted_at timestamptz;
ALTER TABLE company_memberships ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1;

-- A link auto-created by the old posting flow was never an onboarding request.
-- Mark it for resubmission once and require a fresh review of its listings.
UPDATE jobs j SET review_status='pending', reviewed_by=NULL, reviewed_at=NULL,
  review_reason=NULL, revision=j.revision+1
FROM company_memberships m WHERE m.recruiter_id=j.recruiter_id AND m.company=j.company
  AND m.submitted_at IS NULL AND j.review_status='approved';
UPDATE company_memberships SET review_status='rejected', submitted_at=now(),
  review_reason='Complete onboarding and submit your company details for review.',
  verified_at=NULL, verified_by=NULL, verified_email=NULL WHERE submitted_at IS NULL;
ALTER TABLE company_memberships ALTER COLUMN submitted_at SET DEFAULT now();
ALTER TABLE company_memberships ALTER COLUMN submitted_at SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = 'jobs'::regclass AND conname = 'jobs_membership_fk') THEN
    ALTER TABLE jobs ADD CONSTRAINT jobs_membership_fk FOREIGN KEY (recruiter_id, company)
      REFERENCES company_memberships (recruiter_id, company);
    ALTER TABLE jobs ADD CONSTRAINT jobs_review_metadata CHECK (
      (review_status = 'pending' AND reviewed_by IS NULL AND reviewed_at IS NULL) OR
      (review_status <> 'pending' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
    );
  END IF;
END $$;

-- Audit independent decisions by ID. Keep the history even when a reviewer's
-- privileges are removed. Do not copy names, email addresses or Resumes.
CREATE TABLE IF NOT EXISTS review_events (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  reviewer_id        uuid NOT NULL,
  membership_id      uuid NOT NULL,
  job_id             uuid,
  action             text NOT NULL CHECK (action IN ('company_verified', 'company_revoked', 'job_approved', 'job_rejected')),
  mailbox_verified   boolean NOT NULL DEFAULT false,
  authority_verified boolean NOT NULL DEFAULT false,
  created_at         timestamptz NOT NULL DEFAULT now(),
  CHECK ((job_id IS NOT NULL) = (action IN ('job_approved', 'job_rejected'))),
  CHECK (mailbox_verified = (action = 'company_verified') AND authority_verified = mailbox_verified)
);

ALTER TABLE review_events ADD COLUMN IF NOT EXISTS reason text;
-- Never label an earlier decision with the title of a later resubmission.
-- Historical events without a snapshot keep a NULL title and their job ID.
ALTER TABLE review_events ADD COLUMN IF NOT EXISTS job_title text;
CREATE OR REPLACE FUNCTION snapshot_review_title() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  SELECT title INTO NEW.job_title FROM jobs WHERE id=NEW.job_id;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER snapshot_review_title BEFORE INSERT ON review_events
  FOR EACH ROW WHEN (NEW.job_id IS NOT NULL) EXECUTE FUNCTION snapshot_review_title();
ALTER TABLE review_events DROP CONSTRAINT IF EXISTS review_events_action_check;
ALTER TABLE review_events DROP CONSTRAINT IF EXISTS review_events_check;
ALTER TABLE review_events ADD CONSTRAINT review_events_action_check CHECK (
  (job_id IS NULL AND action IN ('company_verified', 'company_rejected', 'company_revoked')) OR
  (job_id IS NOT NULL AND action IN ('job_approved', 'job_rejected', 'job_revoked'))
);
ALTER TABLE review_events DROP CONSTRAINT IF EXISTS review_events_reason_check;
-- Preserve old decisions that predate required explanations.
ALTER TABLE review_events ADD CONSTRAINT review_events_reason_check CHECK (
  action IN ('company_verified', 'job_approved') OR
  (reason IS NOT NULL AND length(btrim(reason)) BETWEEN 1 AND 1000)
) NOT VALID;

CREATE OR REPLACE VIEW recruitment_links AS
SELECT m.id AS membership_id, m.recruiter_id, m.company,
       u.email AS recruiter_email, p.full_name AS recruiter_name,
       (p.role = 'recruiter' AND u.disabled_at IS NULL AND u.verified_email = u.email
         AND m.review_status = 'approved' AND m.verified_email = u.email
         AND m.verified_by IS NOT NULL
         AND m.verified_at + interval '180 days' > clock_timestamp()) IS TRUE AS company_verified,
       (u.verified_email = u.email) IS TRUE AS email_verified, u.disabled_at,
       m.position, m.website, m.evidence, m.review_status, m.review_reason,
       m.submitted_at, m.reviewed_at, m.revision,
       m.verified_at + interval '180 days' AS reverify_at
FROM company_memberships m
JOIN users u ON u.id = m.recruiter_id
JOIN profiles p ON p.id = m.recruiter_id;

-- Lock in account, membership, then listing order for writes involving
-- multiple rows. Authorization cannot be supplied in the request body.
CREATE OR REPLACE FUNCTION queue_job_review() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM users WHERE id=NEW.recruiter_id FOR SHARE;
  PERFORM 1 FROM recruitment_links
    WHERE recruiter_id=NEW.recruiter_id AND company=NEW.company AND company_verified FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Company approval required' USING ERRCODE = 'HX003';
  END IF;
  NEW.review_status := 'pending';
  NEW.reviewed_by := NULL;
  NEW.reviewed_at := NULL;
  NEW.review_reason := NULL;
  NEW.revision := CASE WHEN TG_OP='INSERT' THEN 1 ELSE OLD.revision+1 END;
  RETURN NEW;
END $$;

CREATE OR REPLACE TRIGGER queue_job_review
  BEFORE INSERT OR UPDATE OF recruiter_id, company, title, location, type, description,
    requirements, skills_required, salary_min, salary_max ON jobs
  FOR EACH ROW EXECUTE FUNCTION queue_job_review();

-- A decision made from a stale view of publication state must be retried.
CREATE OR REPLACE FUNCTION bump_pause_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.revision := OLD.revision+1;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER bump_pause_revision BEFORE UPDATE OF is_active ON jobs
  FOR EACH ROW WHEN (NEW.is_active IS DISTINCT FROM OLD.is_active)
  EXECUTE FUNCTION bump_pause_revision();

-- Caller locks the recruiter account first. Revoking authority must invalidate
-- every listing approval, even when the same company is approved again later.
CREATE OR REPLACE FUNCTION revoke_recruiter_memberships(
  p_recruiter_id uuid, p_reviewer_id uuid, p_reason text, p_membership_id uuid DEFAULT NULL
) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  link record;
BEGIN
  IF p_recruiter_id = p_reviewer_id OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'Invalid revocation';
  END IF;
  FOR link IN
    UPDATE company_memberships SET review_status='revoked', review_reason=p_reason, reviewed_at=now(),
      verified_by=NULL, verified_email=NULL, verified_at=NULL, revision=revision+1
    WHERE recruiter_id=p_recruiter_id AND review_status='approved'
      AND (p_membership_id IS NULL OR id=p_membership_id)
    RETURNING id, company
  LOOP
    INSERT INTO review_events (reviewer_id, membership_id, action, reason)
      VALUES (p_reviewer_id, link.id, 'company_revoked', p_reason);
    WITH revoked AS (
      UPDATE jobs SET review_status='revoked', review_reason=p_reason, reviewed_by=p_reviewer_id,
        reviewed_at=now(), revision=revision+1
      WHERE recruiter_id=p_recruiter_id AND company=link.company AND review_status='approved'
      RETURNING id
    )
    INSERT INTO review_events (reviewer_id, membership_id, job_id, action, reason)
      SELECT p_reviewer_id, link.id, id, 'job_revoked', p_reason FROM revoked;
  END LOOP;
END $$;
REVOKE EXECUTE ON FUNCTION revoke_recruiter_memberships(uuid, uuid, text, uuid) FROM PUBLIC;

-- Recruiter access to existing applicants continues during a pause only.
-- Revoking the company link, changing the work email or rejecting a job
-- immediately removes access as well as public visibility.
CREATE OR REPLACE VIEW approved_jobs AS
SELECT j.* FROM jobs j JOIN recruitment_links r USING (recruiter_id, company)
WHERE r.company_verified AND j.review_status = 'approved';

CREATE OR REPLACE VIEW public_jobs AS
SELECT id, title, company, location, type, description, requirements,
       skills_required, salary_min, salary_max, created_at, is_active, revision
FROM approved_jobs WHERE is_active;

-- A bookmark references a job, never a copy of its listing or an application.
-- Resolve current visibility through public_jobs at read and save time.
CREATE TABLE IF NOT EXISTS saved_jobs (
  seeker_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  job_id uuid NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (seeker_id, job_id)
);
CREATE INDEX IF NOT EXISTS saved_jobs_job_id ON saved_jobs(job_id);

CREATE TABLE IF NOT EXISTS applications (
  id            uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  job_id        uuid REFERENCES jobs(id) ON DELETE CASCADE NOT NULL,
  seeker_id     uuid REFERENCES profiles(id) ON DELETE CASCADE NOT NULL,
  status        text DEFAULT 'applied' CHECK (status IN ('applied', 'reviewing', 'selected', 'rejected')),
  cover_letter  text,
  resume_text   text,
  applied_at    timestamptz DEFAULT now(),
  UNIQUE (job_id, seeker_id)
);

-- Legacy text and version 1 encrypted inline files stay readable. All new
-- PDFs live in the private bucket. A reservation precedes every remote PUT.
-- Expired reservations and withdrawn files are handled by the same outbox.
CREATE TABLE IF NOT EXISTS resume_objects (
  id uuid PRIMARY KEY,
  application_id uuid NOT NULL,
  byte_count integer NOT NULL CHECK (byte_count BETWEEN 30 AND 8388637),
  phase text NOT NULL DEFAULT 'staging' CHECK (phase IN ('staging', 'live', 'deleting')),
  due_at timestamptz DEFAULT now() + interval '10 minutes',
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 10),
  CHECK ((phase = 'live') = (due_at IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_resume_objects_due ON resume_objects(due_at) WHERE due_at IS NOT NULL;
-- Older applications have no authoritative revision. Do not backfill them
-- from a potentially newer listing. New submissions must match the locked job.
ALTER TABLE applications ADD COLUMN IF NOT EXISTS job_revision integer CHECK (job_revision > 0);
-- Never infer a decision time from application age. Historical terminal
-- decisions without a known timestamp are excluded from automated retention.
ALTER TABLE applications ADD COLUMN IF NOT EXISTS decided_at timestamptz;
CREATE INDEX IF NOT EXISTS idx_applications_decided ON applications(decided_at, id)
  WHERE decided_at IS NOT NULL;

CREATE OR REPLACE FUNCTION record_application_decision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    NEW.decided_at := CASE WHEN NEW.status IN ('selected','rejected') THEN clock_timestamp() END;
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER record_application_decision BEFORE UPDATE OF status ON applications
  FOR EACH ROW EXECUTE FUNCTION record_application_decision();

ALTER TABLE applications ADD COLUMN IF NOT EXISTS resume_pdf bytea;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS resume_object_id uuid REFERENCES resume_objects(id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_applications_object ON applications(resume_object_id)
  WHERE resume_object_id IS NOT NULL;

-- The same transition applies to a new submission or an owner migrating an
-- old PDF. Claiming under a row lock makes it impossible to attach an object
-- concurrently with a cleanup lease. Triggers run in the caller's transaction.
CREATE OR REPLACE FUNCTION attach_resume_object() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.resume_object_id IS NOT NULL THEN
    RAISE EXCEPTION 'Cannot reassign an application file' USING ERRCODE = 'HX002';
  END IF;
  IF NEW.resume_pdf IS NOT NULL OR NEW.resume_text IS NOT NULL THEN
    RAISE EXCEPTION 'Invalid file reference' USING ERRCODE = 'HX002';
  END IF;
  UPDATE resume_objects SET phase='live', due_at=NULL
   WHERE id=NEW.resume_object_id AND application_id=NEW.id AND phase='staging' AND due_at > now();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid file reference' USING ERRCODE = 'HX002';
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER link_resume_object BEFORE INSERT OR UPDATE OF resume_object_id ON applications
  FOR EACH ROW EXECUTE FUNCTION attach_resume_object();

-- Account/job cascades use the same deletion path as candidate withdrawal.
CREATE OR REPLACE FUNCTION release_resume_object() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE resume_objects SET phase='deleting', due_at=now()
   WHERE id=OLD.resume_object_id AND phase='live';
  RETURN OLD;
END $$;
CREATE OR REPLACE TRIGGER unlink_resume_object AFTER DELETE ON applications
  FOR EACH ROW WHEN (OLD.resume_object_id IS NOT NULL) EXECUTE FUNCTION release_resume_object();

-- A report never changes publication on its own. Keep the reporter ID for
-- deduplication and conflict checks only, separate from the admin projection.
CREATE TABLE IF NOT EXISTS job_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  seeker_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  job_snapshot jsonb NOT NULL,
  category text NOT NULL CHECK (category IN ('fee_request','fraud','inappropriate','other')),
  details text CHECK (length(details) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','dismissed','revoked')),
  reason text CHECK (length(btrim(reason)) BETWEEN 1 AND 1000),
  reviewed_by uuid CHECK (reviewed_by <> seeker_id),
  reviewed_at timestamptz,
  CHECK ((status='pending' AND num_nonnulls(reason, reviewed_by, reviewed_at)=0) OR
         (status<>'pending' AND num_nonnulls(reason, reviewed_by, reviewed_at)=3))
);
CREATE INDEX IF NOT EXISTS idx_job_reports_hour ON job_reports(seeker_id, created_at);

-- Lock the account, employer and listing in the same order as moderation.
-- A waiting application or report rechecks visibility after a concurrent
-- pause, account suspension or revocation commits.
CREATE OR REPLACE FUNCTION require_open_listing(listing uuid, seeker uuid)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM users WHERE id=seeker AND disabled_at IS NULL AND verified_email=email FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Email verification required' USING ERRCODE = 'HX006';
  END IF;
  PERFORM 1 FROM users u JOIN jobs j ON j.recruiter_id=u.id
    WHERE j.id=listing FOR SHARE OF u;
  PERFORM 1 FROM company_memberships m JOIN jobs j USING (recruiter_id,company)
    WHERE j.id=listing FOR SHARE OF m;
  PERFORM 1 FROM public_jobs j JOIN profiles p ON p.id=seeker
    WHERE j.id=listing AND p.role='seeker' FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Job unavailable' USING ERRCODE = 'HX001';
  END IF;
END $$;

-- Legacy reports have no trustworthy revision. Preserve their original
-- snapshots and outcomes. The insert trigger requires a revision for new rows.
ALTER TABLE job_reports ADD COLUMN IF NOT EXISTS job_revision integer CHECK (job_revision > 0);
CREATE UNIQUE INDEX IF NOT EXISTS idx_job_reports_revision ON job_reports(job_id, seeker_id, job_revision);
ALTER TABLE job_reports DROP CONSTRAINT IF EXISTS job_reports_job_id_seeker_id_key;

-- Compare just the reported facts. A pause changes the review revision
-- without invalidating a report about otherwise unchanged content.
CREATE OR REPLACE FUNCTION report_snapshot(j jobs) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object('id', j.id, 'title', j.title, 'company', j.company, 'location', j.location,
           'type', j.type, 'description', j.description, 'requirements', j.requirements,
           'skills_required', j.skills_required, 'salary_min', j.salary_min, 'salary_max', j.salary_max);
$$;

CREATE OR REPLACE FUNCTION check_open_report() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM users WHERE id=NEW.seeker_id AND disabled_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Job unavailable' USING ERRCODE = 'HX001';
  END IF;
  PERFORM require_open_listing(NEW.job_id, NEW.seeker_id);
  SELECT report_snapshot(j) INTO NEW.job_snapshot FROM jobs j
    WHERE j.id=NEW.job_id AND j.revision=NEW.job_revision;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Listing changed' USING ERRCODE = 'HX008';
  END IF;
  -- Pausing a role changes its revision but does not close an open report.
  -- A legacy dismissal still counts if the published content is identical.
  IF EXISTS (SELECT FROM job_reports WHERE seeker_id=NEW.seeker_id AND job_id=NEW.job_id AND
             (job_revision=NEW.job_revision OR (job_snapshot=NEW.job_snapshot AND
               (status='pending' OR (job_revision IS NULL AND status='dismissed'))))) THEN
    RAISE EXCEPTION 'Already reported' USING ERRCODE = '23505';
  END IF;
  IF (SELECT count(*) FROM job_reports WHERE seeker_id=NEW.seeker_id
      AND created_at > statement_timestamp()-interval '1 hour') >= 5 THEN
    RAISE EXCEPTION 'Reporting limit reached' USING ERRCODE = 'HX005';
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER check_open_report BEFORE INSERT ON job_reports
  FOR EACH ROW EXECUTE FUNCTION check_open_report();


-- Applies equally to direct listing removal, company revocation and account
-- suspension. A conflicted reviewer cannot resolve their own report indirectly.
CREATE OR REPLACE FUNCTION close_job_reports() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT FROM job_reports WHERE job_id=NEW.id AND status='pending' AND seeker_id=NEW.reviewed_by) THEN
    RAISE EXCEPTION 'Another reviewer is required' USING ERRCODE='HX004';
  END IF;
  UPDATE job_reports SET status='revoked', reason=NEW.review_reason,
    reviewed_by=NEW.reviewed_by, reviewed_at=NEW.reviewed_at
    WHERE job_id=NEW.id AND status='pending';
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER close_job_reports AFTER UPDATE OF review_status ON jobs
  FOR EACH ROW WHEN (NEW.review_status='revoked') EXECUTE FUNCTION close_job_reports();

CREATE OR REPLACE FUNCTION check_open_application() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM require_open_listing(NEW.job_id, NEW.seeker_id);
  IF NEW.resume_text IS NOT NULL OR NEW.resume_pdf IS NOT NULL OR NEW.resume_object_id IS NULL
      OR length(NEW.cover_letter) > 5000 THEN
    RAISE EXCEPTION 'Invalid application' USING ERRCODE = 'HX002';
  END IF;
  IF NOT EXISTS (SELECT FROM public_jobs WHERE id=NEW.job_id AND revision=NEW.job_revision) THEN
    RAISE EXCEPTION 'Listing changed' USING ERRCODE = 'HX008';
  END IF;
  NEW.status := 'applied';
  RETURN NEW;
END $$;

CREATE OR REPLACE TRIGGER check_open_application
  BEFORE INSERT OR UPDATE OF job_id, seeker_id ON applications
  FOR EACH ROW EXECUTE FUNCTION check_open_application();

CREATE TABLE IF NOT EXISTS ai_daily_usage (
  usage_day date PRIMARY KEY,
  calls integer NOT NULL CHECK (calls > 0)
);

CREATE INDEX IF NOT EXISTS idx_jobs_recruiter ON jobs(recruiter_id);
CREATE INDEX IF NOT EXISTS idx_jobs_active ON jobs(is_active);
CREATE INDEX IF NOT EXISTS idx_applications_job ON applications(job_id);
CREATE INDEX IF NOT EXISTS idx_applications_seeker ON applications(seeker_id);

-- Short-lived deduplication receipts remain through withdrawal. No raw
-- client key, cover letter or PDF is stored in this table.
CREATE TABLE IF NOT EXISTS write_receipts (
  request_key bytea PRIMARY KEY CHECK (octet_length(request_key) = 32),
  fingerprint bytea NOT NULL CHECK (octet_length(fingerprint) = 32),
  result_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_receipts_age ON write_receipts(created_at);

-- Commit notification intent with the application, never with a remote mail
-- request. Retain at most one receipt and the latest status per application.
-- Withdrawal removes both. Do not copy contact details or applicant text here.
CREATE TABLE IF NOT EXISTS application_notices (
  application_id    uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  kind              text NOT NULL CHECK (kind IN ('submitted','status')),
  event_id          uuid NOT NULL DEFAULT gen_random_uuid(),
  status            text NOT NULL CHECK (status IN ('applied','reviewing','selected','rejected')),
  recipient_digest  bytea NOT NULL CHECK (octet_length(recipient_digest)=32),
  created_at        timestamptz NOT NULL DEFAULT now(),
  attempts          integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  last_attempt_at   timestamptz,
  due_at            timestamptz DEFAULT now(),
  outcome           text CHECK (outcome IN ('sent','skipped','failed')),
  PRIMARY KEY (application_id,kind),
  CHECK ((due_at IS NULL) = (outcome IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_application_notices_due
  ON application_notices(due_at) WHERE due_at IS NOT NULL;

CREATE OR REPLACE FUNCTION queue_application_notice() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' AND OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NEW;
  END IF;
  INSERT INTO application_notices (application_id, kind, status, recipient_digest)
    SELECT NEW.id, CASE WHEN TG_OP='INSERT' THEN 'submitted' ELSE 'status' END,
           NEW.status, sha256(convert_to(email,'UTF8'))
    FROM users WHERE id=NEW.seeker_id AND disabled_at IS NULL AND verified_email=email
  ON CONFLICT (application_id, kind) DO UPDATE SET
    event_id=gen_random_uuid(), status=EXCLUDED.status, recipient_digest=EXCLUDED.recipient_digest,
    attempts=0, created_at=now(), outcome=NULL,
    -- Coalesce rapid changes to limit repeated mail for this application.
    due_at=greatest(now(),application_notices.last_attempt_at + interval '1 minute');
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER queue_application_notice AFTER INSERT OR UPDATE OF status ON applications
  FOR EACH ROW EXECUTE FUNCTION queue_application_notice();
COMMIT;
