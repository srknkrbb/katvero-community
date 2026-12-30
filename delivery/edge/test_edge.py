import json
import unittest
from intake import encode, registrations
from common import address


class Edge(unittest.TestCase):
    def test_scope(self):
        ip = "192.168.1.10:8080"
        clients = [dict(org=i, collector="local", sha256=str(i)*64, targets=[ip]) for i in (2, 3)]
        a, b = registrations(clients).values()
        rows = [dict(target=ip,state="up")]
        one, logs = encode(a, rows, 123456789)
        two, _ = encode(b, rows, 123456789)
        self.assertNotEqual(one,two)
        self.assertEqual(json.loads(one)["metric"]["instance"],"kvc:2:local:"+ip)
        self.assertEqual(json.loads(logs)["streams"][0]["stream"]["katvero_org"],"2")
        for change in [dict(org=3), dict(target="10.0.0.1:80"), dict(state="raw text")]:
            with self.assertRaises((KeyError,ValueError)):
                encode(a,[dict(rows[0],**change)],1)
        with self.assertRaises(ValueError):
            registrations(clients+clients)
        for value in ["example.org:80", "169.254.169.254:80","192.168.1.10:0","192.168.1.10:65536"]:
            with self.assertRaises(ValueError):
                address(value)
