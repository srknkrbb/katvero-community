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

class Buffered(unittest.TestCase):
    def test_atomic_cursor_and_delivery(self):
        import tempfile
        from pathlib import Path
        from unittest.mock import patch
        from buffered import open_buffer, enqueue, drain
        from intake import batch
        import time
        ip = "192.168.1.10:8080"
        with tempfile.TemporaryDirectory() as folder, patch("buffered.system",return_value=dict(
                memory_total_bytes=4,memory_available_bytes=1,cpu_busy_ticks=7,cpu_total_ticks=9)):
            root = Path(folder)
            path = root/"application.jsonl"
            path.write_text('{"event":"job","level":"info","unknown":"omitted_marker"}\ninvalid\n{"event":"job"')
            db = open_buffer(root/"events.db")
            rows = [dict(target=ip,state="up")]
            enqueue(db,rows,path)
            drain(db,lambda _:False)
            db.close()
            db = open_buffer(root/"events.db")
            with path.open("a") as f:
                f.write(',"level":"error"}\n')
            enqueue(db,rows,path)
            samples=[]
            drain(db,lambda s:samples.append(s) is None)
            self.assertEqual([s["pending"] for s in samples],[1,0])
            self.assertEqual([s["events"][0]["level"] for s in samples],["info","error"])
            self.assertNotIn("omitted_marker",json.dumps(samples))
            self.assertEqual(samples[-1]["skipped"],1)
            self.assertEqual(db.execute("SELECT COUNT(*) FROM queue").fetchone()[0],0)
            scope=("2","local",{ip})
            metrics,logs=batch(scope,samples[0],time.time_ns())
            self.assertIn(b"katvero_memory_total_bytes",metrics)
            self.assertIn(b"application",logs)
            with self.assertRaises(ValueError):
                batch(scope,dict(samples[0],org=3),time.time_ns())
            with self.assertRaises(ValueError):
                batch(scope,dict(samples[0],events=[dict(event="job",level="info",body="raw")]),time.time_ns())
            with patch("buffered.LIMIT",2):
                for _ in range(4):
                    enqueue(db,rows)
            self.assertEqual(db.execute("SELECT dropped FROM stats").fetchone()[0],2)
            db.close()
