# Public release guard

Run this command once per release from a trusted, exclusive release runner with the pinned Node version and Git. It checks the existing free public Render service. It never deploys a candidate, changes plan settings, signs in, sends email, touches staging or restores a database. Run the offline suite with `node --test operations/rollout/guard.test.js backend/test/uptime.test.js`.

## Before rollout

1. Complete the standard release and recovery checks. Fetch the reviewed Git commits locally. Record the last healthy Render deployment ID and its full Git SHA before deploying the next release. Confirm the previous artifact is retained and the Render dashboard offers rollback. Check the saved variables, secret files, environment groups, migrations, grants, session format and external dependencies for backward compatibility. A rollback can restore old credentials or settings.
2. Keep auto-deploy off and serialize deployment, verification and any recovery under the same exclusive release lock. Prevent manual deploys and other writers during that window. Render's [rollback API](https://api-docs.render.com/reference/rollback-deploy) accepts a target ID without a conditional current-deployment ID. The guard checks the service and fresh deploy history again immediately before its single POST. A competing writer could still race that call. Use read-only mode wherever exclusivity cannot be guaranteed.
3. Use a protected runner secret for `RENDER_API_KEY` with only the necessary service and deployment permissions. Keep it out of the app, PR builds, command arguments, source control and logs. Set `RENDER_SERVICE_ID` to the public service's `srv-` ID. After the release is live, set `EXPECTED_DEPLOY_ID` to its `dep-` ID and `EXPECTED_SHA` to its full, lowercase 40-character Git SHA from the approved release. Do not derive the expected SHA from a health response.

## Verify or automatically revert

The default is read-only. This also works before upgrading, with the current deployment as the expected release, to confirm the proposed rollback target is healthy.

```sh
node operations/rollout/guard.js
```

To make automatic rollback the post-deploy step, additionally supply the recorded `KNOWN_GOOD_DEPLOY_ID`, `KNOWN_GOOD_SHA` and a protected `ROLLBACK_REVIEWED` approval value containing the exact candidate and target IDs separated by a slash, e.g. `dep-11111111/dep-22222222`. Approve only after the compatibility review. Invoke this once immediately after Render reports the candidate live.

```sh
node operations/rollout/guard.js --apply
```

Both commits must have identical [compatibility declarations](compatibility.json) matching the trusted runner. Change the relevant field with every backward-incompatible change to password readers, schema, sessions or runtime configuration. The declaration supplements operator review. The first dual-reader release has no compatible predecessor. Use verification only for that rollout and for same-SHA configuration changes. Follow the [password migration](../../backend/PASSWORD_SCREENING.md#argon2id-migration) and retain a dual-reader build before enabling Argon2id writes.

The guard checks the service, newest live deploy ID, exact commit, fresh signed-out public health response, local login entry point and uncached database-backed location counts. Only four matching login or count failures over at least a minute can trigger rollback. Each attempt needs a fresh healthy response identifying the exact commit. Missing identity, stale health, gateway errors, redirects, throttling, inconsistent failures or timeouts require operator review if the probes never fully recover.

The candidate must be live for at most 15 minutes with no competing deploy, and the pinned target must be the immediately preceding deactivated release in the ten most recent entries, less than seven days old. Render decides final artifact availability. See [retention and rollback behavior](https://render.com/docs/rollbacks). The guard never follows redirects and limits each response to 64 KiB and 12 seconds. It checks the new rollback ID up to 12 times at ten-second intervals and repeats all public probes on the known-good SHA.

| Result | Exit | Action |
| --- | --- | --- |
| `healthy` | 0 | Release verified |
| `restored` | 2 | Prior release verified. Stop promotion and investigate the failed release. |
| `unconfirmed` | 1 | A rollback request was attempted. Inspect Render and check the public SHA before any further action. Never retry automatically. |
| `unhealthy`, `inconclusive`, `configuration`, `incompatible`, `blocked` | 1 | No rollback request sent. Inspect the release, configuration, dependencies and eligibility. |

Keep incident details private. The command emits only a fixed status. A successful rollback does not verify database restoration, authenticated flows or email delivery.
