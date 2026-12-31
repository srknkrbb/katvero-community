# SPDX-License-Identifier: AGPL-3.0-only
import unittest
from doctor import BASE, ONESHOT, inspect


class DoctorTest(unittest.TestCase):
    def setUp(self):
        self.rows = {n: dict(Service=n, State="exited" if n in ONESHOT else "running", ExitCode=0) for n in BASE}
        self.rows["gateway"]["Publishers"] = [dict(URL="127.0.0.1", Protocol="tcp", TargetPort=8080, PublishedPort=18976)]

    def test_base(self):
        self.assertEqual(inspect(self.rows.values()), ([], [18976]))

    def test_failures(self):
        del self.rows["mailer"]
        self.rows["init"]["ExitCode"] = 1
        self.rows["logs"]["Health"] = "unhealthy"
        self.rows["gateway"]["Publishers"][0]["URL"] = "0.0.0.0"
        findings, ports = inspect(self.rows.values())
        self.assertEqual(len(findings), 5)
        self.assertFalse(ports)
