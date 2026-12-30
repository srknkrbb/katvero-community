# SPDX-License-Identifier: AGPL-3.0-only
"""Durable FIFO and a transactional cursor over one operator-mounted JSONL file."""
import json
import os
import sqlite3
import time
from pathlib import Path

LIMIT = 2160
EVENTS = {"request", "startup", "shutdown", "job", "exception"}
LEVELS = {"debug", "info", "warning", "error", "critical"}


def event(row):
    if not isinstance(row, dict) or not isinstance(row.get("event"), str) or row["event"] not in EVENTS:
        raise ValueError()
    level = row.get("level")
    if not isinstance(level, str) or level not in LEVELS:
        raise ValueError()
    result = dict(event=row["event"], level=level)
    for k, low, high in (("status", 100, 599), ("duration_ms", 0, 86400000)):
        if k in row:
            if type(row[k]) != int or not low <= row[k] <= high:
                raise ValueError()
            result[k] = row[k]
    return result


def read_events(path, cursor):
    events, skipped = [], 0
    with path.open("rb") as f:
        st = os.fstat(f.fileno())
        key = f"{st.st_dev}:{st.st_ino}"
        if cursor and cursor[0] == key and cursor[1] <= st.st_size:
            f.seek(cursor[1])
        for _ in range(32):
            pos = f.tell()
            line = f.readline(65537)
            if not line.endswith(b"\n"):
                if len(line) > 65536:
                    # Discard an overlong physical line, never parse a suffix.
                    while line and not line.endswith(b"\n"):
                        line = f.readline(65537)
                    skipped += 1
                else:
                    f.seek(pos)
                break
            try:
                events.append(event(json.loads(line)))
            except (ValueError, RecursionError):
                skipped += 1
        return events, (key, f.tell()), skipped


def system():
    mem = {a.rstrip(":"): int(b) for a,b,*_ in map(str.split,Path("/proc/meminfo").read_text().splitlines())}
    ticks = list(map(int,Path("/proc/stat").read_text().splitlines()[0].split()[1:9]))
    return dict(memory_total_bytes=mem["MemTotal"]*1024, memory_available_bytes=mem["MemAvailable"]*1024,
                cpu_busy_ticks=sum(ticks)-ticks[3]-ticks[4], cpu_total_ticks=sum(ticks))


def open_buffer(path):
    db = sqlite3.connect(path)
    db.executescript("""
    PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS queue(id INTEGER PRIMARY KEY AUTOINCREMENT,body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS cursor(id INTEGER PRIMARY KEY,file TEXT,pos INTEGER);
    CREATE TABLE IF NOT EXISTS stats(id INTEGER PRIMARY KEY,dropped INTEGER,skipped INTEGER);
    INSERT OR IGNORE INTO stats VALUES(1,0,0);
    """)
    return db


def enqueue(db, rows, path=None):
    sample = dict(at=time.time_ns(), checks=rows, system=system(), events=[], source="disabled")
    with db:
        if path:
            try:
                events, cursor, skipped = read_events(path,db.execute("SELECT file,pos FROM cursor").fetchone())
                db.execute("REPLACE INTO cursor VALUES(1,?,?)",cursor)
                db.execute("UPDATE stats SET skipped=skipped+?",(skipped,))
                sample.update(events=events,source="ready")
            except OSError:
                sample["source"] = "unavailable"
        db.execute("INSERT INTO queue(body) VALUES(?)",(json.dumps(sample),))
        # A powered-off site can return with batches older than the ingest window.
        db.execute("DELETE FROM queue WHERE id <= (SELECT max(id)-? FROM queue) OR id IN "
                   "(SELECT id FROM queue WHERE json_extract(body,'$.at') < ?)",
                   (LIMIT, sample["at"]-86390*10**9))
        db.execute("UPDATE stats SET dropped=dropped+changes()")


def drain(db, send):
    for _ in range(12):
        item = db.execute("SELECT id,body FROM queue ORDER BY id LIMIT 1").fetchone()
        if not item:
            return
        idx, body = item
        sample = json.loads(body)
        sample["pending"] = db.execute("SELECT count(*)-1 FROM queue").fetchone()[0]
        sample["dropped"],sample["skipped"] = db.execute("SELECT dropped,skipped FROM stats").fetchone()
        if not send(sample):
            return
        with db:
            db.execute("DELETE FROM queue WHERE id=?",(idx,))
