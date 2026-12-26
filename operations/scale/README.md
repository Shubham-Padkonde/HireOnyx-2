# Run multiple HireOnyx processes locally

This optional profile runs two to eight copies of the same public build behind HAProxy on one trusted Linux host. It leaves the single-process Render service unchanged. It provides process failover within a host. The host, its proxy and shared stores remain single points of failure.

## Try it without any credentials

Use the repository's Node version and HAProxy 3 on your PATH. From the repository root run

```sh
node --test operations/scale/profile.test.mjs
```

The test creates temporary Node servers and a worker fixture on loopback. It checks that requests reach both processes, a 503 removes a replica, a crash triggers replacement, incoming forwarding headers are overwritten and a dropped POST reaches the servers exactly once. It requires no cloud services, database or Redis. The generated traffic tests routing, without exercising real candidate data or email.

## Run the application

Build the public bundle and complete the [public deployment checks](../../LAUNCH.md) and [PDF isolation checks](../../PDF-ISOLATION.md) first. Use a disposable deployment with a shared PostgreSQL database and object storage. Keep runtime credentials outside the checkout in a private environment file readable only by the operator. Avoid an additional backend `.env`. Provision for the sum of the database connections across all replicas. Keep the session secret, storage key, build, canonical HTTPS origin and grants consistent.

In addition to the public runtime settings, supply these variables.

| Setting | Value |
| --- | --- |
| `REDIS_URL` | A Redis 7+ endpoint for shared quotas and cache |
| `CACHE_NAMESPACE` | A distinct deployment identifier of 3–40 lowercase letters, digits or hyphens |
| `PDF_QUEUE_URL` | A separate restricted Redis 7+ endpoint for the PDF queue |
| `PDF_QUEUE_KEY` | A fresh random 32-byte key encoded as 64 hex characters, distinct from storage and session keys |
| `REPLICAS` | Defaults to 2, maximum 8 |
| `PROXY_PORT` | Defaults to 8080 |
| `REPLICA_BASE_PORT` | First in a contiguous block of free ports, default 18081 |

Use verified `rediss://` connections or isolated loopback `redis://` for local tests. Keep Redis private. Use separate queue credentials with no access to cache, quota or application state.

```sh
node --env-file=/private/hireonyx-scale.env operations/scale/launch.mjs --worker
```

The supervisor sets production and strict isolation mode, starts `backend/serve-public.js` with `REPLICA_MODE=shared` and `TRUST_PROXY_HOPS=1`, and uses exponential restart delays capped at 30 seconds. The optional `--worker` starts `backend/scripts/pdf-worker.js` with only PATH, runtime and isolation modes, queue settings and the namespace. Omit it if a dedicated worker already serves that queue. Environment filtering alone does not isolate processes at the operating-system level. For separate host privileges, run the dedicated worker under a different unprivileged account with no access to application credentials.

## Check routing

```sh
curl --fail http://127.0.0.1:8080/api/health
```

The listener and individual replicas bind to loopback only. HAProxy sets the forwarded address to the direct peer, discards client-supplied forwarding information, and never retries requests. It probes `/api/health` every second. A failed health check removes a server. Two successes return it to rotation. A request already in flight during a crash can still fail. Check the application status before manually repeating a submission.

Use this HTTP listener only on a trusted private host. It does not terminate TLS or accept an upstream proxy's forwarded identity. Public traffic requires a separately reviewed HTTPS ingress and network boundary. Keep direct replica ports private and count trusted hops for the actual topology. Press Ctrl+C or send SIGTERM to stop the profile.
