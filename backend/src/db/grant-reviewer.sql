-- Dedicated production reviewer. Use psql -X -f in a private owner session.
-- Verify identity and provision the independent key first. With restricted
-- first-reviewer pairing, finish enrollment after the grant and before opening signup.
-- Never enter a seed, code, password or token at either prompt.
\set ON_ERROR_STOP on
\prompt 'Verified account UUID: ' account_id
\prompt 'Verified sign-in email: ' account_email
BEGIN;
SET LOCAL lock_timeout = '5s';
WITH account AS (
  UPDATE users u SET session_version = u.session_version + 1
  FROM profiles p
  WHERE u.id = :'account_id'::uuid AND u.email = :'account_email'
    AND p.id = u.id AND p.email = u.email AND p.role = 'seeker'
    AND u.disabled_at IS NULL AND u.verified_email = u.email
    AND (u.password_hash ~ '^[$]2[aby][$](0[4-9]|1[0-4])[$][./A-Za-z0-9]{53}$'
        OR u.password_hash ~ '^[$]argon2id[$]v=19[$]m=19456,t=2,p=1[$][A-Za-z0-9+/]{21}[AQgw][$][A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]$')
    AND NOT EXISTS (SELECT FROM users WHERE lower(btrim(email)) LIKE '%.test'
                    OR password_hash = '!invite-no-login')
  RETURNING u.id
)
INSERT INTO reviewers (user_id) SELECT id FROM account;
-- A UUID primary key limits this to zero or one. Abort on a mismatch. A
-- duplicate grant already aborts the transaction, including the session bump.
\if :ROW_COUNT
COMMIT;
\echo Reviewer granted. Sign in again and confirm authenticator access.
\else
DO $$ BEGIN RAISE EXCEPTION 'No eligible production reviewer matched. No changes saved.'; END $$;
\endif
