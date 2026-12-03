"""Short-lived, purpose-specific email challenges. Only digests are persisted."""
import hashlib
import hmac
import logging
import os
import secrets
from datetime import timedelta

import httpx
from fastapi import HTTPException
from sqlalchemy import text

from auth import hash_password, utcnow_naive
from database import set_user_scope

logger = logging.getLogger("interview_api")
INVALID = "This code is invalid or expired. Request a new code if needed."
NOTICE = "If this email is eligible, a code will arrive shortly. Check your spam folder too."


def enabled():
    return os.getenv("EMAIL_VERIFICATION_ENABLED", "false").lower() == "true"


def delivery_config():
    provider = os.getenv("EMAIL_PROVIDER", "resend").strip().lower()
    if provider not in {"resend", "brevo"}:
        raise HTTPException(503, "Email verification is temporarily unavailable.")
    key = os.getenv(provider.upper() + "_API_KEY", "").strip()
    sender = os.getenv(provider.upper() + "_FROM_EMAIL", "").strip()
    if not enabled() or not key or not sender:
        raise HTTPException(503, "Email verification is temporarily unavailable.")
    return provider, key, sender


def digest(value):
    key = os.environ["AUTH_SECRET"].strip().encode()
    return hmac.new(key, ("email-code-v1:" + value).encode(), hashlib.sha256).hexdigest()


def scope(db, email, purpose):
    mailbox = digest(email)
    if db.get_bind().dialect.name == "postgresql":
        db.execute(text("SELECT set_config('app.mailbox', :mailbox, true)"), {"mailbox": mailbox})
    return {"mailbox": mailbox, "purpose": purpose}


def deliver(email, purpose, code):
    action = "verify your email" if purpose == "register" else "reset your password"
    message = (f"Use {code} to {action} for Interview Prep Assistant. "
               "It expires in 5 minutes. Never share this code. If you did not request it, ignore this email.")
    provider, key, sender = delivery_config()
    subject = "Interview Prep Assistant \u2014 " + action.capitalize()
    html = (f"<h2>Interview Prep Assistant</h2><p>Use this code to {action}.</p>"
            f"<p style='font-size:30px;letter-spacing:5px'><strong>{code}</strong></p>"
            "<p>Expires in 5 minutes. Never share this code.</p>"
            "<p>If you did not request this, ignore this email.</p>")
    if provider == "brevo":
        url = "https://api.brevo.com/v3/smtp/email"
        headers = {"api-key": key}
        body = {
            "sender": {"name": "Interview Prep Assistant", "email": sender},
            "to": [{"email": email}], "subject": subject,
            "textContent": message, "htmlContent": html,
        }
    else:
        url = "https://api.resend.com/emails"
        headers = {"Authorization": "Bearer " + key}
        body = {"from": sender, "to": [email], "subject": subject, "text": message, "html": html}
    try:
        response = httpx.post(url, timeout=10, headers=headers, json=body)
        response.raise_for_status()
    except httpx.HTTPError as exc:
        logger.error("%s delivery failed (%s, status %s)", provider, type(exc).__name__,
                     getattr(getattr(exc, "response", None), "status_code", "unavailable"))


def request_code(db, email, purpose, tasks):
    delivery_config()
    existing = db.execute(text("SELECT id FROM public.lookup_auth_user(:email)"), {"email": email}).scalar()
    if bool(existing) != (purpose == "reset"):
        return {"message": NOTICE}
    params = scope(db, email, purpose)
    code = f"{secrets.randbelow(1000000):06d}"
    now = utcnow_naive()
    # A conditional upsert enforces cooldown across workers and simultaneous requests.
    issued = db.execute(text("""
        INSERT INTO email_codes (mailbox, purpose, digest, sent_at, attempts)
        VALUES (:mailbox, :purpose, :digest, :now, 0)
        ON CONFLICT (mailbox, purpose) DO UPDATE
        SET digest = excluded.digest, sent_at = excluded.sent_at, attempts = 0
        WHERE email_codes.sent_at <= :cutoff RETURNING mailbox
    """), {**params, "digest": digest(f"{purpose}:{email}:{code}"), "now": now,
           "cutoff": now - timedelta(seconds=60)}).scalar()
    db.commit()
    if issued:
        tasks.add_task(deliver, email, purpose, code)
    return {"message": NOTICE}


def consume(db, email, purpose, code):
    params = scope(db, email, purpose)
    # Lock through the account change. Failed attempts must survive the HTTP error.
    row = db.execute(text("""
        UPDATE email_codes SET attempts = attempts + 1
        WHERE mailbox = :mailbox AND purpose = :purpose AND attempts < 5 AND sent_at > :cutoff
        RETURNING digest
    """), {**params, "cutoff": utcnow_naive() - timedelta(minutes=5)}).scalar()
    if not row or not hmac.compare_digest(row, digest(f"{purpose}:{email}:{code}")):
        db.commit()
        raise HTTPException(400, INVALID)
    db.execute(text("DELETE FROM email_codes WHERE mailbox = :mailbox AND purpose = :purpose"), params)


def mark_verified(db, user_id):
    set_user_scope(db, user_id)
    db.execute(text("UPDATE users SET email_verified_at = :now WHERE id = :uid"),
               {"now": utcnow_naive(), "uid": user_id})


def reset_password(db, email, code, password):
    delivery_config()
    consume(db, email, "reset", code)
    uid = db.execute(text("SELECT id FROM public.lookup_auth_user(:email)"), {"email": email}).scalar()
    if not uid:
        raise HTTPException(400, INVALID)
    mark_verified(db, uid)
    db.execute(text("UPDATE users SET password_hash = :password WHERE id = :uid"),
               {"password": hash_password(password), "uid": uid})
    db.execute(text("UPDATE auth_sessions SET revoked_at = :now WHERE user_id = :uid AND revoked_at IS NULL"),
               {"now": utcnow_naive(), "uid": uid})
    db.commit()
    return {"message": "Password updated. Sign in with your new password."}
