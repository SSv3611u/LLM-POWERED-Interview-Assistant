import os

from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import sessionmaker, declarative_base

DATABASE_URL = os.getenv("DATABASE_URL", "").strip()
if not DATABASE_URL:
    raise RuntimeError("DATABASE_URL must point to the Supabase PostgreSQL database.")

if DATABASE_URL.startswith("postgres://"):
    DATABASE_URL = "postgresql+psycopg://" + DATABASE_URL[len("postgres://"):]
elif DATABASE_URL.startswith("postgresql://"):
    DATABASE_URL = "postgresql+psycopg://" + DATABASE_URL[len("postgresql://"):]

engine = create_engine(
    DATABASE_URL,
    connect_args={"sslmode": "require"},
    pool_pre_ping=True,
    hide_parameters=True,
)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()

@event.listens_for(SessionLocal, "after_begin")
def _apply_user_scope(session, transaction, connection):
    user_id = session.info.get("app_user_id")
    if user_id is not None:
        connection.execute(text("SELECT set_config('app.user_id', :user_id, true)"), {"user_id": str(user_id)})


def set_user_scope(session, user_id: int):
    """Set the RLS identity now, including when a query already opened a transaction."""
    session.info["app_user_id"] = user_id
    if not session.in_transaction():
        return  # after_begin applies the scope on the next transaction.
    session.execute(text("SELECT set_config('app.user_id', :user_id, true)"), {"user_id": str(user_id)})

def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
