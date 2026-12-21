-- PostgreSQL 14+. Authoritative schema for both new databases and upgrades
-- from the Node/pg schema. Back up first, stop the old API and run as owner:
-- psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f src/db/schema.sql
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
UPDATE jobs SET is_active = false WHERE is_active IS NULL;
ALTER TABLE jobs ALTER COLUMN is_active SET NOT NULL;

INSERT INTO company_memberships (recruiter_id, company)
SELECT DISTINCT recruiter_id, company FROM jobs ON CONFLICT DO NOTHING;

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

-- Any future content edit also needs a new review. Pausing or resuming a
-- listing never changes its approval. Exact names avoid transferring a
-- membership to another (even similarly named) employer.
CREATE OR REPLACE FUNCTION queue_job_review() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO company_memberships (recruiter_id, company)
  VALUES (NEW.recruiter_id, NEW.company) ON CONFLICT DO NOTHING;
  NEW.review_status := 'pending';
  NEW.reviewed_by := NULL;
  NEW.reviewed_at := NULL;
  RETURN NEW;
END $$;

CREATE OR REPLACE TRIGGER queue_job_review
  BEFORE INSERT OR UPDATE OF recruiter_id, company, title, location, type, description,
    requirements, skills_required, salary_min, salary_max ON jobs
  FOR EACH ROW EXECUTE FUNCTION queue_job_review();

-- Audit independent decisions by ID. Keep the history even when a reviewer's
-- privileges are removed. Do not copy names, email addresses or résumés.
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

CREATE OR REPLACE VIEW recruitment_links AS
SELECT m.id AS membership_id, m.recruiter_id, m.company,
       u.email AS recruiter_email, p.full_name AS recruiter_name,
       (p.role = 'recruiter' AND m.verified_email = u.email) IS TRUE AS company_verified
FROM company_memberships m
JOIN users u ON u.id = m.recruiter_id
JOIN profiles p ON p.id = m.recruiter_id;

-- Recruiter access to existing applicants continues during a pause only.
-- Revoking the company link, changing the work email or rejecting a job
-- immediately removes access as well as public visibility.
CREATE OR REPLACE VIEW approved_jobs AS
SELECT j.* FROM jobs j JOIN recruitment_links r USING (recruiter_id, company)
WHERE r.company_verified AND j.review_status = 'approved';

CREATE OR REPLACE VIEW public_jobs AS
SELECT id, title, company, location, type, description, requirements,
       skills_required, salary_min, salary_max, created_at, is_active
FROM approved_jobs WHERE is_active;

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

-- Lock every row underlying the visibility decision until insertion commits.
-- If a concurrent pause, rejection or revocation got the lock first, PostgreSQL
-- waits and checks the updated row before allowing this application.
CREATE OR REPLACE FUNCTION check_open_application() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM public_jobs j JOIN profiles p ON p.id = NEW.seeker_id
    WHERE j.id = NEW.job_id AND p.role = 'seeker' FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Job unavailable' USING ERRCODE = 'HX001';
  END IF;
  IF NEW.resume_text IS NULL OR btrim(NEW.resume_text) = '' OR length(NEW.resume_text) > 30000
      OR length(NEW.cover_letter) > 5000 THEN
    RAISE EXCEPTION 'Invalid application text' USING ERRCODE = 'HX002';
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
COMMIT;
