import os
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))
os.environ.setdefault("DATABASE_URL", "postgresql+psycopg://user:pass@localhost/test")
os.environ.setdefault("AUTH_SECRET", "test-only-secret-that-is-at-least-32-characters")
