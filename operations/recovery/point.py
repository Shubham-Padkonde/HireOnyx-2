"""One private Neon branch per UTC day. Run only from the isolated scheduler."""
import http.client
import json
import os
import re
import sys
import time
from datetime import datetime, timedelta, timezone

LIFETIME = timedelta(hours=72)
PREFIX = "hx-recover-"
FREE = {"free", "free_v2", "free_v3"}


class Stop(Exception):
    """Only constant descriptions and HTTP status codes may reach Actions."""


def require(ok, reason):
    if not ok:
        raise Stop(reason)


def instant(value):
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    require(parsed.utcoffset() is not None, "Missing timezone.")
    return parsed.astimezone(timezone.utc)


def request(path, body=None):
    # Never follow redirects or accept a configurable base URL. Do not include
    # database credentials, auth headers or returned response text in logs.
    key = os.environ.get("NEON_KEY", "")
    require(key and key.isascii() and key.isprintable(), "Missing project key.")
    conn = http.client.HTTPSConnection("console.neon.tech", timeout=12)
    try:
        data = json.dumps(body).encode() if body is not None else None
        headers = {"Authorization": "Bearer " + key, "Accept": "application/json",
                   "Content-Type": "application/json"}
        conn.request("POST" if data else "GET", "/api/v2/projects/" + path, data, headers)
        response = conn.getresponse()
        label = "creation" if data else ("buckets" if path.endswith("/buckets") else
                 "endpoints" if path.endswith("/endpoints") else
                 "branches" if "/" in path else "project")
        require(response.status == (201 if data else 200),
                "Neon " + label + " returned HTTP " + str(response.status) + ".")
        raw = response.read(1048577)
        require(len(raw) <= 1048576, "Unexpected response size.")
        return json.loads(raw)
    finally:
        conn.close()


def buckets(api, path):
    items = api(path + "/buckets")["buckets"]
    names = {item["name"] for item in items if item["access_level"] == "private"}
    require(names and len(names) == len(items), "Expected only private buckets.")
    return names


def identifier(value):
    require(re.fullmatch(r"br-[a-z0-9-]+", value), "Invalid branch identifier.")
    return value


def run(project, parent, expected_name, now, api=request, wait=time.sleep):
    require(re.fullmatch(r"[a-z0-9-]+", project), "Invalid project.")
    identifier(parent)
    meta = api(project)["project"]
    require(meta["id"] == project and meta["name"] == expected_name, "Wrong Neon project.")
    owner = meta.get("owner") or {}
    require(owner.get("subscription_type") in FREE, "Free plan not verified.")
    limit = min(10, owner.get("branches_limit", 10))
    root = project + "/branches"
    listing = api(root + "?limit=100")
    require(not (listing.get("pagination") or {}).get("next"), "Incomplete inventory.")
    branches = listing["branches"]
    roots = [b for b in branches if b.get("default") is True]
    require(len(roots) == 1 and roots[0]["id"] == parent and
            roots[0]["current_state"] == "ready" and not roots[0].get("expires_at"),
            "Default parent unavailable or changed.")
    original = buckets(api, root + "/" + parent)
    today = PREFIX + now.date().isoformat()
    existing = [b for b in branches if b["name"] == today]
    require(len(existing) <= 1, "Ambiguous recovery point.")
    if existing:
        child = existing[0]
    else:
        require(len(branches) < limit - 1 and
                sum(b["name"].startswith(PREFIX) for b in branches) < 4,
                "Insufficient free branch capacity.")
        # No endpoint, reset, update, purge or deletion. Neon expires the
        # child. Never retry a POST blindly if the response is ambiguous.
        expires = (now + LIFETIME).strftime("%Y-%m-%dT%H:%M:%SZ")
        child = api(root, {"branch": {"name": today, "parent_id": parent,
                     "init_source": "parent-data", "expires_at": expires}})["branch"]
    child_id = identifier(child["id"])
    require(child_id != parent, "Unexpected branch identifier.")
    path = root + "/" + child_id
    for attempt in range(12):
        child = api(path)["branch"]
        require(child["id"] == child_id and child["name"] == today and
                child["parent_id"] == parent and child["project_id"] == project and
                child["default"] is False and child.get("init_source", "parent-data") == "parent-data",
                "Recovery point identity mismatch.")
        if child["current_state"] == "ready":
            break
        require(child["current_state"] in ("init", "creating") and attempt < 11,
                "Recovery point did not become ready.")
        wait(3)
    created = instant(child["created_at"])
    expiry = instant(child["expires_at"])
    require(abs((expiry - created - LIFETIME).total_seconds()) <= 120 and
            now - timedelta(days=1) <= created <= now + timedelta(minutes=2) and
            expiry > now, "Invalid recovery point expiry.")
    require(api(path + "/endpoints")["endpoints"] == [], "Unexpected compute.")
    require(buckets(api, path) == original, "Private bucket inventory changed.")
    return "Verified" if existing else "Created and verified"


def main():
    try:
        result = run(os.environ["PROJECT_ID"], os.environ["PARENT_ID"],
                     os.environ["PROJECT_NAME"], datetime.now(timezone.utc))
    except Stop as exc:
        print("Recovery check stopped.", str(exc))
        return 1
    except Exception:
        print("Recovery incomplete. Inspect the project privately before retrying.")
        return 1
    print(result, "a 72-hour point with inherited private buckets and no compute.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
