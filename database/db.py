import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

@contextmanager
def transaction():
    db = sqlite3.connect(os.getenv("COLLAB_DB", str(ROOT / "database" / "collab.sqlite3")))
    db.row_factory = sqlite3.Row
    try:
        db.execute("PRAGMA foreign_keys = ON")
        with db:
            yield db
    finally:
        db.close()

def initialize():
    with transaction() as db:
        db.execute("PRAGMA journal_mode = WAL")
        db.executescript((ROOT / "database" / "schema.sql").read_text(encoding="utf-8-sig"))
