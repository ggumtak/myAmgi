"""Synthetic, content-free collections. Only copies in the private run directory are opened."""
import json
import shutil
import sqlite3
import time
from contextlib import closing

IDS = set(range(101, 109))


def shared_seeds(root):
    # Use Central to encode each preset, then vary just that one blob on the
    # same populated database (including identical model IDs and timestamps).
    base = root / "0" / "collection.anki2"
    populate(base)
    for mix in (1, 2):
        path = root / str(mix) / "collection.anki2"
        with closing(sqlite3.connect(path)) as db:
            blob, = db.execute("SELECT config FROM deck_config WHERE id=1").fetchone()
        shutil.copyfile(base, path)
        with closing(sqlite3.connect(path)) as db, db:
            db.execute("UPDATE deck_config SET config=? WHERE id=1", (blob,))


def set_study_day(db, epoch):
    # Set local rollover about 12 hours away, with 30 whole scheduling days.
    now = time.localtime(epoch)
    hour = (now.tm_hour + 12) % 24
    today = epoch - 12 * 3600 - now.tm_min * 60 - now.tm_sec
    db.execute("UPDATE col SET crt=?", (today - 30 * 86400,))
    # Fresh collections can omit rollover until the first scheduling call.
    # Otherwise Anki falls back to 04:00 even though crt uses our chosen hour.
    db.execute("""INSERT INTO config(key, usn, mtime_secs, val) VALUES('rollover', -1, ?, ?)
                  ON CONFLICT(key) DO UPDATE SET val=excluded.val""", (epoch, str(hour).encode()))


def populate(path):
    with closing(sqlite3.connect(path)) as db, db:
        set_study_day(db, int(time.time()))
        mid, = db.execute("SELECT min(id) FROM notetypes").fetchone()
        for cid in sorted(IDS):
            db.execute("INSERT INTO notes VALUES(?,?,?,0,-1,'',?,'',0,0,'')",
                       (cid, f"p1-{cid}", mid, "\x1f"))
            # Unique positions / review dates remove all random tie breaks.
            kind, due, ivl, factor, reps = ((0, cid - 100, 0, 0, 0) if cid < 105
                                            else (2, cid - 78, 7, 2500, 3))
            db.execute("INSERT INTO cards VALUES(?,?,1,0,0,-1,?,?,?,?,?,?,0,0,0,0,0,'')",
                       (cid, cid, kind, kind, due, ivl, factor, reps))


def snapshot(path, clock):
    with closing(sqlite3.connect(path)) as db:
        db.row_factory = sqlite3.Row

        def rows(table, key="id"):
            return [dict(row) for row in db.execute(f"SELECT * FROM {table} ORDER BY {key}")]

        cards = rows("cards")
        reviews = rows("revlog")
        config = rows("config", "key")
        presets = rows("deck_config")
        decks = rows("decks")
        for row in cards:
            row["mod"] -= clock
            if row["data"]:
                row["data"] = json.loads(row["data"])
                if "lrt" in row["data"] and reviews:
                    row["data"]["lrt"] -= reviews[0]["id"] // 1000
        for row in config:
            # Opening the collection refreshes offsets before the timed study.
            del row["mtime_secs"]
            row["val"] = json.loads(row["val"])
        for row in presets:
            row["config"] = row["config"].hex()
        for row in decks:
            row["mtime_secs"] -= clock
            row["common"] = row["common"].hex()
            row["kind"] = row["kind"].hex()
        if reviews:
            base = reviews[0]["id"]
            for row in reviews:
                row["id"] -= base
        return dict(cards=cards, config=config, presets=presets, decks=decks, revlog=reviews)


def result(directory, mix):
    run = json.loads((directory / f"{mix}.json").read_text())
    path = directory / f"{mix}-{run['attempt']}" / "collection.anki2"
    return dict(trace=run["trace"], **snapshot(path, run["clock"]))


def validate(run, mix):
    trace, log = run["trace"], run["revlog"]
    events = [item["event"] for item in trace]
    order = [item["kind"] for item in trace
             if item["event"] not in ("undo", "redo", "resume") and "id" in item]
    first = ["REVIEW", "NEW"] * 4
    if mix == 1:
        first = ["REVIEW"] * 4 + ["NEW"] * 4
    if mix == 2:
        first = ["NEW"] * 4 + ["REVIEW"] * 4
    if (order != first + ["LEARNING"] * 2 or events.count("again") != 2
            or events[2:4] != ["undo", "redo"] or events.count("resume") != 1
            or trace[0]["counts"] != [4, 0, 4] or trace[-1]["counts"] != [0, 0, 0]):
        raise ValueError(f"incomplete newMix {mix} trace: {events} {order}")
    for i, item in enumerate(trace):
        if item["event"] in ("undo", "redo", "resume"):
            previous = trace[i - (1 if item["event"] == "resume" else 2)]
            if item != dict(previous, event=item["event"]):
                raise ValueError(f"failed {item['event']} in newMix {mix}")
    if ({row["id"] for row in run["cards"]} != IDS or {row["cid"] for row in log} != IDS
            or [row["time"] for row in log] != list(range(700, 710))
            or [row["id"] for row in log] != list(range(0, 15000, 1500))
            or [row["ease"] for row in log].count(1) != 2):
        raise ValueError(f"incomplete cards or revlog in newMix {mix}")
