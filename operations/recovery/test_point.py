import contextlib
import io
import os
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

import point

NOW = datetime(2026, 12, 23, 3, 17, 32, tzinfo=timezone.utc)
NAME = "hx-recover-2026-12-23"


class Point(unittest.TestCase):
    def setUp(self):
        self.owner = dict(subscription_type="free_v3", branches_limit=10)
        self.source = dict(id="br-main", default=True, current_state="ready", name="production")
        self.child = dict(id="br-copy", project_id="project", parent_id="br-main",
                          current_state="ready", name=NAME, init_source="parent-data",
                          created_at=NOW.isoformat(), expires_at=(NOW + timedelta(hours=72)).isoformat())
        self.child["default"] = False
        self.items = [self.source]
        self.original = [{"name": "files", "access_level": "private"}]
        self.copy = self.original.copy()
        self.endpoints = []
        self.writes = []
        self.next = None

    def api(self, path, data=None):
        root = "project/branches"
        if data is not None:
            self.assertEqual(path, root)
            self.writes.append(data)
            self.items.append(self.child)
            return {"branch": self.child}
        return {
            "project": {"project": {"id": "project", "name": "staging", "owner": self.owner}},
            root + "?limit=100": {"branches": self.items, "pagination": {"next": self.next}},
            root + "/br-main/buckets": {"buckets": self.original},
            root + "/br-copy": {"branch": self.child},
            root + "/br-copy/endpoints": {"endpoints": self.endpoints},
            root + "/br-copy/buckets": {"buckets": self.copy},
        }[path]

    def check(self):
        return point.run("project", "br-main", "staging", NOW, self.api, lambda _: None)

    def test_daily_and_idempotent(self):
        self.assertEqual(self.check(), "Created and verified")
        self.assertEqual(self.check(), "Verified")
        self.assertEqual(self.writes, [{"branch": dict(parent_id="br-main", name=NAME,
                         init_source="parent-data", expires_at="2026-12-26T03:17:32Z")}])

    def test_no_creation_for_unknown_or_paid_plan(self):
        for plan in [None, "unknown", "launch", "scale"]:
            self.owner["subscription_type"] = plan
            with self.assertRaises(point.Stop):
                self.check()
        self.assertFalse(self.writes)

    def test_capacity_and_pagination(self):
        self.next = "more"
        with self.assertRaises(point.Stop):
            self.check()
        self.next = None
        self.items.extend({"name": str(i)} for i in range(8))
        with self.assertRaises(point.Stop):
            self.check()
        self.assertFalse(self.writes)

    def test_only_ready_pinned_parent(self):
        for key, value in [("id", "br-unexpected"), ("current_state", "init"),
                           ("expires_at", "tomorrow"), ("default", False)]:
            with patch.dict(self.source, {key: value}), self.assertRaises(point.Stop):
                self.check()
        self.assertFalse(self.writes)

    def test_private_bucket_required(self):
        for self.original in [[], [{"name": "x", "access_level": "public_read"}]]:
            with self.assertRaises(point.Stop):
                self.check()
        self.assertFalse(self.writes)

    def test_bad_copy_never_recreated(self):
        self.items.append(self.child)
        for key, value in [("init_source", "parent-schema"), ("parent_id", "br-other"),
                           ("current_state", "init"), ("project_id", "elsewhere"),
                           ("expires_at", NOW.isoformat()), ("expires_at", "2027-01-02T13:30:00Z")]:
            with patch.dict(self.child, {key: value}), self.assertRaises(point.Stop):
                self.check()
        self.assertFalse(self.writes)

    def test_no_compute_and_same_private_buckets(self):
        self.endpoints = [{}]
        with self.assertRaises(point.Stop):
            self.check()
        self.endpoints = []
        self.copy = [{"name": "other", "access_level": "private"}]
        with self.assertRaises(point.Stop):
            self.check()
        self.assertEqual(len(self.writes), 1)

    def test_fixed_destination_and_no_body_or_key_in_errors(self):
        with patch("http.client.HTTPSConnection") as client, patch.dict(os.environ, {
            "NEON_KEY": "never-log", "PROJECT_NAME": "staging", "PROJECT_ID": "project",
            "PARENT_ID": "br-main"}), contextlib.redirect_stdout(io.StringIO()) as out:
            resp = client.return_value.getresponse.return_value
            resp.status = 302
            self.assertEqual(point.main(), 1)
            resp.read.assert_not_called()
            client.assert_called_once_with("console.neon.tech", timeout=12)
            resp.status = 200
            resp.read.side_effect = ValueError("never-log")
            self.assertEqual(point.main(), 1)
            self.assertNotIn("never-log", out.getvalue())


if __name__ == "__main__":
    unittest.main()
