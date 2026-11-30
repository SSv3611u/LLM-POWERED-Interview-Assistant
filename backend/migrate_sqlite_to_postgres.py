"""One-time transfer of the local SQLite records to the PostgreSQL DATABASE_URL."""

import sqlite3
from pathlib import Path

from dotenv import load_dotenv
from sqlalchemy import MetaData, Table, text

load_dotenv(Path(__file__).with_name(".env"))

import models  # noqa: F401 - registers ORM tables on Base.metadata
from database import Base, engine


SOURCE = Path(__file__).with_name("interview_prep.db")
TABLES = ("users", "interview_sessions", "questions", "answers", "evaluation_records")


def main():
    if not SOURCE.is_file():
        raise SystemExit(f"SQLite source database not found: {SOURCE}")

    with sqlite3.connect(SOURCE) as source:
        source.row_factory = sqlite3.Row
        rows_by_table = {
            table_name: [dict(row) for row in source.execute(f'SELECT * FROM "{table_name}"')]
            for table_name in TABLES
        }

    Base.metadata.create_all(bind=engine)
    metadata = MetaData()
    with engine.begin() as target:
        target_counts = {
            table_name: target.execute(text(f'SELECT COUNT(*) FROM "{table_name}"')).scalar_one()
            for table_name in TABLES
        }
        if any(target_counts.values()):
            raise SystemExit(
                "Target database already has application records. Refusing to merge or duplicate data."
            )

        for table_name in TABLES:
            rows = rows_by_table[table_name]
            if rows:
                target_table = Table(table_name, metadata, autoload_with=target)
                target.execute(target_table.insert(), rows)

        for table_name in TABLES:
            target.execute(text(
                "SELECT setval(pg_get_serial_sequence(:table_name, 'id'), "
                f"GREATEST(COALESCE((SELECT MAX(id) FROM \"{table_name}\"), 1), 1), "
                f"EXISTS (SELECT 1 FROM \"{table_name}\"))"
            ), {"table_name": f"public.{table_name}"})

    for table_name, rows in rows_by_table.items():
        print(f"Migrated {len(rows)} rows from {table_name}")
    print(f"Source SQLite database preserved at: {SOURCE}")


if __name__ == "__main__":
    main()
