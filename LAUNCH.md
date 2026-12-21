# HireOnyx launch checklist

Use a private staging deployment with fictional data first. The review branch is a demo. Keep the public application closed to real résumés until the following checks pass. A passing local suite does not verify your hosting, backups, DNS or inbox delivery.

## 1. Protect existing accounts and data

- [ ] Retire previously shared demo credentials, including any reused elsewhere. Disable or remove those accounts where appropriate, inspect sign-in history and revoke old sessions by rotating the API signing secret. Treat any credentials published in Git history as exposed.
- [ ] Confirm the production database is the Node/pg schema. The legacy Supabase schema requires a separate migration. Create an encrypted backup and rehearse restoring it on an isolated database before changing live data.
- [ ] Keep production, staging and local databases, API keys, email senders and reviewer accounts separate. Check which branches both hosts auto-deploy. Vercel Git deployments are disabled for `fix/hireonyx-review`.

## 2. Configure the server

Use Node.js 24, the **backend** root, `npm ci --include=optional` and `npm start`. The native PDF renderer needs the platform package. Keep at least one API instance running for delivery retries. Use the backend host's secret manager. Never paste secret values in chat, a support ticket, a Vite variable or a build log.

| Backend variable | Required setting |
| --- | --- |
| `NODE_ENV` | `production` |
| `FRONTEND_URL` | Exact HTTPS origin. Use `https://hireonyx-frontend.vercel.app` only if it stays the public address. |
| `DATABASE_URL` | Private PostgreSQL 14+ connection as the restricted API login. Remote TLS must validate. URL query parameters cannot disable validation. Configure trusted roots separately if needed. |
| `JWT_SECRET` | Fresh random signing secret per environment. Rotating it invalidates existing sessions and outstanding challenges. |
| `RESUME_ENCRYPTION_KEY` | A different 32-byte secret encoded as 64 hex characters. Keep it stable across restarts and replicas. The API refuses to start without it. |
| `EMAIL_PROVIDER` | `resend` |
| `RESEND_API_KEY` | Sending-only key scoped to the verified domain. |
| `RESEND_FROM` | One plain email address on that domain, without a display name. |
| `ADMIN_TOTP_SECRETS` | Private JSON mapping approved account UUIDs to distinct authenticator seeds. An empty object disables unlock. |
| `TRUST_PROXY_HOPS` | Default 0. Only increase after verifying a fixed trusted proxy chain and blocking direct connections. Confirm rate limits work for separate real clients. |
| `OPENROUTER_DAILY_CALL_LIMIT` | Leave at 0. Keep `OPENROUTER_API_KEY` and `OPENROUTER_MODEL` unset for local keyword matching only. |

Generate each of the two secrets separately, in a private terminal. Run the command twice and save each result to its own setting.

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

**Back up the PDF key separately from PostgreSQL.** Test a restore with a fictional application and download it after a restart. A new key cannot read previously stored documents. Before rotating, plan a controlled re-encryption and account for older backups. There is no automatic re-keying. Legacy application text and cover letters do not use this field encryption. Encrypt the database volume and backups.

## 3. Apply database changes and grant access

In staging first, stop the previous API before cutover. Run the following as the database owner from the repository root. Keep migrations and reviewer administration out of the application's login.

```sh
psql "$ADMIN_DATABASE_URL" -v ON_ERROR_STOP=1 -f backend/src/db/schema.sql
# On first install, provision hireonyx_runtime and hireonyx_api using the grants file comments.
psql "$ADMIN_DATABASE_URL" -v ON_ERROR_STOP=1 -f backend/src/db/runtime-grants.sql
```

- [ ] Verify the restricted login cannot create tables, add reviewers, change audit history or insert résumé text. Reapply grants after upgrades. New submissions require the new API and frontend together.
- [ ] Review existing listings, historical access and company approvals before reopening intake. Prior text applications remain readable. No original PDF can be recovered for them.
- [ ] Follow [admin setup](README.md#set-up-the-separate-admin-panel). Independently confirm each reviewer, enroll a unique authenticator, then provision the reviewer via the owner-only transaction in [runtime-grants.sql](backend/src/db/runtime-grants.sql). Sign in again at `/admin`. Test rejection of a reused code and removal of reviewer access. Have a second person available for conflicts and recovery.

## 4. Connect the frontend and email

- [ ] Use **frontend** as the Vercel root, `npm run build` and `dist`. Set `VITE_BACKEND_URL` to the HTTPS API origin. The checked-in [Vercel policy](frontend/vercel.json) allows `https://hireonyx-backend-production.up.railway.app`. If the API changes, update `connect-src` and rebuild. An address in source control does not confirm that a service is live.
- [ ] Verify a domain you control in [Resend](https://resend.com/domains). Publish its exact DNS records and check verification. Create the [sending key](https://resend.com/api-keys) on the server. Test recruiter and candidate codes, password reset, password-change alert, application receipt and status updates in controlled inboxes. Check delivery, bounces, complaints, expiry and duplicate suppression. No separate SMS service is required. See [email checks](REVIEW.md#email-acceptance-checks).

## 5. Approve the release

- [ ] Place the API behind HTTPS. Block caching of private responses. Enforce shared request limits across replicas, upload timeouts and body limits allowing a 5 MiB file plus bounded multipart overhead. Limit concurrent downloads. Keep authorization headers, codes, application bodies and PDF bytes out of proxy and application logs.
- [ ] Run PDF processing with OS-level CPU, memory, file and network restrictions. The current forked processes have deadlines, limited filesystem access and a bounded JS heap. The native graphics library still needs resource isolation. Validate the hosting environment or move rendering to a dedicated isolated service. Review [OWASP's upload guidance](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html).
- [ ] Set alerts for unusual downloads, access denials, privileged actions, failed mail, resource usage and database growth. Review dependencies and arrange an independent security assessment before collecting applicant data.
- [ ] Replace fictional-data and demo notices with accurate operator contact information, processing and retention terms, deletion and backup procedures, and an incident response process. There is no automated retention schedule. Decide how to provide an accessible alternative to image-only documents. Staff the recruiter, listing and safety queues.
- [ ] In staging, verify the [complete workflow](README.md#demonstrate-the-workflow) on an actual phone and desktop. Include one searchable PDF, one scan, a non-PDF rejection, applicant download, recruiter download, denial for another recruiter, revocation, withdrawal and restore testing. Do not rely on the health endpoint alone.
- [ ] Keep intake closed until the tested version, matching database grants, secrets and origins are in place. If the release fails, reconcile writes before restoring a compatible snapshot. Never blindly roll back to the text-only API against the PDF schema.
