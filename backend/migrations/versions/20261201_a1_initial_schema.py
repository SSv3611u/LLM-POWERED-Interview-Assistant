"""Adopt the application's SQLAlchemy schema as an Alembic baseline.

Revision ID: 20261201_a1
Revises:
"""
from alembic import op

revision = "20261201_a1"
down_revision = None
branch_labels = None
depends_on = None


def upgrade():
    # checkfirst adopts existing Supabase tables and creates any missing ones.
    from models import Base
    Base.metadata.create_all(bind=op.get_bind(), checkfirst=True)


def downgrade():
    raise RuntimeError("The initial schema is a data-bearing baseline and must not be dropped automatically.")
