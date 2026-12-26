# Offline password screening

Registration, password changes and password recovery check the entire proposed password before saving it. Recovery checks the password before consuming a reset code. Existing sign-ins keep their original behavior.

For screening, HireOnyx normalizes a copy using Unicode NFKC, trims the outer whitespace, then lowercases it. The original and normalized strings must each have at least 15 Unicode code points. The existing 72-byte UTF-8 limit still applies to the original. The account hash uses the original bytes. A separate SHA-256 lookup checks the normalized copy in memory. No password or lookup hash goes to a service or log.

The runtime loads the bundled and supplemental identifiers into a sorted binary list. It clears the temporary lookup buffer after each comparison, including a match. This does not erase the input string from JavaScript memory. Only the offline list builder writes hexadecimal identifiers. Database tests cover legacy sign-in, password changes, reset, and preservation of the exact bytes.

## Argon2id migration

Use the repository-pinned Node.js version. The backend requires [Node 24.7 or later](https://nodejs.org/docs/latest-v24.x/api/crypto.html#cryptoargon2algorithm-parameters-callback) for its asynchronous Argon2 implementation. By default, new signups, password changes and resets use Argon2id v19 with a fresh 16-byte salt and 32-byte tag. We use the [OWASP 19 MiB profile](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#argon2id) with two passes and one lane. Up to two derivations per process use about 38 MiB of working memory in total, plus runtime overhead. The existing text column and restricted grants suffice.

Successful legacy sign-in replaces the hash only if the original credential, session version and account checks still match. Existing sessions stay valid after a hash upgrade. Explicit password changes and resets revoke sessions. All login attempts with well-formed input run both a bcrypt comparison and an Argon2id derivation while legacy accounts exist. Continue enforcing rate limits. The server accepts the original bcrypt formats 2a, 2b and 2y with costs 4 through 14. The historical default was 12. Other profiles require operator review before deployment. The production preflight checks for higher legacy costs without returning password material.

For a rolling upgrade from a bcrypt-only version, use the following sequence separately on staging and production.

1. Run the production preflight against the production target before cutover. Check database restore readiness and keep existing session, mail and storage settings unchanged.
2. Deploy this version temporarily with `PASSWORD_WRITE_FORMAT=bcrypt-bridge` on every instance. It reads both formats, keeps new and legacy password writes on bcrypt at cost 12 or above and leaves existing Argon2id accounts on Argon2id. Test invited logins and record this dual-reader release as the rollback target.
3. After all bcrypt-only processes have drained, remove the variable or set it to `argon2id` and restart every process. Unknown values fail startup. Verify signup, sign-in, reset and change in a disposable test database. Never send hashes or credentials to diagnostics.
4. After the first Argon2id write, roll back only to a release that reads both formats. A bcrypt-only build would lock out migrated users. Keep dual-read support while retained backups or dormant accounts contain bcrypt. Migrate inactive users through normal verified recovery if needed.

## Coverage and limits

The snapshot comes from [Django 6.0's common-password list](https://github.com/django/django/blob/36b5f39d9372147f0e758f590e35ee2b2bc317dd/django/contrib/auth/common-passwords.txt.gz). Django [credits Royce Williams](https://docs.djangoproject.com/en/6.0/topics/auth/passwords/#django.contrib.auth.password_validation.CommonPasswordValidator) for the list. Of 19,640 source entries, 19,592 are already excluded by the normalized length check. The bundled file holds the 48 remaining digests. This is a common-password baseline. It cannot detect every compromised password or guarantee a password is unique.

See [NIST SP 800-63B-4 section 3.1.1.2](https://pages.nist.gov/800-63-4/sp800-63b.html#passwordver) for the whole-password blocklist guidance. No new service or environment variable is required.

## Optional local supplement

To add organization-specific or recently compromised entries, use an approved, trusted data source. Never derive a list from account records, submissions or user passwords. Set `PASSWORD_BLOCKLIST_FILE` to an absolute path outside the repository and web root. Mount a read-only regular file of at most 4 MiB with one 64-character SHA-256 hex digest per line, computed over the UTF-8 bytes of each value after the normalization above. Omit comments and blank lines. Protect the file as sensitive data. These digests are for lookup only and are unsuitable for storing user credentials.

The API loads both lists at startup. A missing, empty or malformed configured file prevents startup. Leave the variable unset to use only the bundled list. Replace an updated file atomically and restart the API.

## Refresh the snapshot

Review the source and license on every Django release, when credible new data becomes available and whenever changing the length or normalization rules. Obtain the pinned gzip file above through a trusted channel. For a new version, verify its provenance and update the source link, SHA-256 pin in the builder and coverage counts. From the backend directory run the following offline commands.

```sh
node scripts/build-password-blocklist.js < /path/to/common-passwords.txt.gz
node --test test/password-screening.test.js
```

Run the integration tests with a disposable `TEST_DATABASE_URL` ending in `_test`. Review the generated `src/services/password-blocklist.sha256` diff and deploy it with the matching policy. The raw source list stays outside the repository.

## Django license

```
Copyright (c) Django Software Foundation and individual contributors.
All rights reserved.

Redistribution and use in source and binary forms, with or without modification,
are permitted provided that the following conditions are met:

    1. Redistributions of source code must retain the above copyright notice,
       this list of conditions and the following disclaimer.

    2. Redistributions in binary form must reproduce the above copyright
       notice, this list of conditions and the following disclaimer in the
       documentation and/or other materials provided with the distribution.

    3. Neither the name of Django nor the names of its contributors may be used
       to endorse or promote products derived from this software without
       specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR
ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
(INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON
ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```
