# Daily recovery points

The separate **private** GitHub Actions repository creates expiring Neon branches, one per UTC date for each project. It runs at 21:17 UTC (02:47 India time the following day), on changes to its workflow or point script, and on manual dispatch. GitHub may delay or skip a scheduled run. Check the time of the most recent verified point before relying on it. Names such as `hx-recover-2026-12-23` use UTC.

On 23 December 2026, the first hosted run created a staging point. A second run rechecked that same point without duplicating it and created one for the beta. Both jobs verified their parent, readiness, 72-hour expiry, absence of compute endpoints and the same set of private bucket names. The console showed zero compute on each new branch. Those runs were triggered by setup, ahead of the first scheduled run.

## What is covered

- [Neon branching](https://neon.com/docs/storage/buckets) preserves PostgreSQL data and the current objects in private buckets when a branch is created. A database-only restore leaves objects unchanged. Do not assume that a branch backdated to an earlier database timestamp also backdates files.
- The [script](point.py) uses only the Neon management API. It does not open a database or copy documents to Actions. A private bucket check does not decrypt a document or confirm its bytes. Retain a separately protected copy of the application's storage key. Never give that key to the scheduler.
- The daily job can lose up to a day's changes even when every run succeeds. Delays or failures increase that window. The provider controls actual expiration and cleanup timing. [Neon Free](https://neon.com/docs/introduction/plans) includes limited database history. Neither history nor branches can recover a lost provider account. See [independent archive verification](../../RESTORE.md#preserve-a-historical-generation).
- A withdrawal stops access in the running application. A recovery point can still contain earlier personal data. Reconcile subsequent withdrawals, revocations, account closures, decisions and mail state privately before restoring access. Never make an old recovery branch the live service by changing a connection string.

## Deployment and credentials

1. In a separate empty **private** repository controlled by the operator, keep the default branch named `main`. Limit write access to trusted operators. A writer can change how the workflow uses credentials. Check included Actions compute and block billed overages before scheduling. Do not use this public application repository to run the jobs.
2. Review [the example workflow](workflow.yml.example). Replace the private repository name and the exact project and default branch IDs. Match each configured project name, including the beta. Install the reviewed `point.py` at the private repository root. Keep a matching copy and its tests here. The public CI only uses fake responses.
3. Use a separate [project-scoped Neon editor key](https://neon.com/docs/manage/api-keys) per project. Store them as private Actions secrets `NEON_STAGING` and `NEON_BETA`. Do not use an organization or personal key. The keys can modify the selected projects. Rotate and revoke them independently. Disable the workflow and revoke access if the repository changes hands or its privacy changes.
4. First install the workflow for staging only, without cron or a beta job. Confirm the staging branch and expiration, then install the reviewed full workflow in `.github/workflows/recovery.yml`. Keep this public example outside the active workflows directory. Do not enable retries by deleting or resetting a branch.
5. Run `python3 -B -m unittest discover -s operations/recovery` from the application root. After an approved change, compare the installed script with this copy. Manually dispatch the private workflow for one project or both if a daily run is missing. Confirm both jobs have a successful conclusion. Never publish API responses.

## Operating limits and recovery

A free-plan check, a pinned default parent, a spare slot and a limit of four overlapping recovery branches constrain creation. A typical day uses three recovery slots, briefly four during expiry overlap. Monitor project storage, object storage, compute and network transfer in the provider dashboard. Old data can continue to consume space. If the plan, quotas, identity, inventory or TTL cannot be verified, inspect the project privately. An interrupted POST may already have created the branch. The same day's retry validates it instead of creating another.

A workflow failure uses the operator's GitHub failure notifications. A missed trigger does not guarantee a notification. Verify the first scheduled run and review run history. Disable the workflow in Actions to pause it. Existing recovery branches still [expire](https://neon.com/docs/guides/branch-expiration). A pause does not freeze them.

For a recovery, record the point and expiry first. With operator approval and after checking free capacity, attach an isolated compute to the chosen branch before it expires. Keep clients, mail and cleanup workers disconnected. Do not reset the branch. Verify SQL grants, file references, encrypted file contents with a separately recovered key, and all actions after the snapshot. For a longer investigation obtain approval to preserve the branch beyond 72 hours. An expiring branch cannot be a parent. Prepare a separately reviewed restore plan before modifying the active project.
