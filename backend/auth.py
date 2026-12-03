import hashlib
import hmac
import os
import secrets
from datetime import datetime, timedelta, timezone

import jwt
from fastapi import Depends, HTTPException, Request
from sqlalchemy.orm import Session, load_only

import models
from database import get_db, set_user_scope

ACCESS_COOKIE_NAME = "interview_access"
REFRESH_COOKIE_NAME = "interview_refresh"
JWT_ISSUER = "interview-prep-assistant"
JWT_AUDIENCE = "interview-prep-assistant-web"
ACCESS_TOKEN_TTL = timedelta(minutes=15)
REFRESH_TOKEN_TTL = timedelta(days=30)

_secret_value = os.getenv("AUTH_SECRET", "").strip()
if len(_secret_value.encode("utf-8")) < 32:
    raise RuntimeError("AUTH_SECRET must be configured with at least 32 random characters.")
_secret = _secret_value.encode("utf-8")
_dummy_password_hash = f"{'0' * 32}${'0' * 64}"


def hash_password(password: str, salt: bytes | None = None) -> str:
    salt = salt or os.urandom(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 310000)
    return f"{salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        salt_hex, digest_hex = stored.split("$", 1)
        candidate = hash_password(password, bytes.fromhex(salt_hex)).split("$", 1)[1]
        return hmac.compare_digest(candidate, digest_hex)
    except (ValueError, TypeError):
        return False


def dummy_password_hash() -> str:
    return _dummy_password_hash


def create_access_token(user_id: int, session_id: int) -> str:
    now = datetime.now(timezone.utc)
    return jwt.encode(
        {
            "sub": str(user_id),
            "sid": str(session_id),
            "typ": "access",
            "iat": now,
            "exp": now + ACCESS_TOKEN_TTL,
            "iss": JWT_ISSUER,
            "aud": JWT_AUDIENCE,
            "jti": secrets.token_urlsafe(16),
        },
        _secret,
        algorithm="HS256",
    )


def read_access_token(token: str) -> tuple[int, int]:
    try:
        claims = jwt.decode(
            token,
            _secret,
            algorithms=["HS256"],
            issuer=JWT_ISSUER,
            audience=JWT_AUDIENCE,
            options={"require": ["exp", "iat", "sub", "sid", "jti", "typ"]},
        )
        if claims.get("typ") != "access":
            raise jwt.InvalidTokenError("Wrong token type")
        return int(claims["sub"]), int(claims["sid"])
    except (jwt.InvalidTokenError, ValueError, TypeError, KeyError) as exc:
        raise HTTPException(status_code=401, detail="Your session has expired. Please sign in again.") from exc


def create_refresh_token() -> str:
    return secrets.token_urlsafe(48)


def hash_refresh_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def utcnow_naive() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def new_refresh_expiry() -> datetime:
    return utcnow_naive() + REFRESH_TOKEN_TTL


def current_user(request: Request, db: Session = Depends(get_db)) -> models.User:
    token = request.cookies.get(ACCESS_COOKIE_NAME)
    if not token:
        raise HTTPException(status_code=401, detail="Sign in is required.")
    user_id, session_id = read_access_token(token)
    set_user_scope(db, user_id)
    auth = models.AuthSession
    user = (db.query(models.User)
            .options(load_only(models.User.id, models.User.name))
            .join(auth, auth.user_id == models.User.id)
            .filter(models.User.id == user_id, auth.id == session_id,
                    auth.revoked_at.is_(None), auth.expires_at > utcnow_naive()).one_or_none())
    if not user:
        raise HTTPException(status_code=401, detail="Your session has expired. Please sign in again.")
    return user
