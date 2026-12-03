import os
from datetime import timedelta
from uuid import uuid4

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import Session

import database
import email_verification as codes
import main


@pytest.fixture
def configured(monkeypatch):
    monkeypatch.setenv("EMAIL_PROVIDER", "resend")
    monkeypatch.setenv("EMAIL_VERIFICATION_ENABLED", "true")
    monkeypatch.setenv("RESEND_API_KEY", "test-only")
    monkeypatch.setenv("RESEND_FROM_EMAIL", "test@example.org")


def test_missing_sender_does_not_allow_unverified_signup(configured, monkeypatch):
    monkeypatch.delenv("RESEND_FROM_EMAIL")
    with pytest.raises(HTTPException) as exc:
        codes.delivery_config()
    assert exc.value.status_code == 503


def test_email_template(configured, monkeypatch):
    sent = []
    def post(url, **kwargs):
        sent.append((url, kwargs["json"]))
        return codes.httpx.Response(200, request=codes.httpx.Request("POST", url))
    monkeypatch.setattr(codes.httpx, "post", post)
    codes.deliver("person@example.org", "reset", "001234")
    url, body = sent[0]
    assert url == "https://api.resend.com/emails"
    assert body["to"] == ["person@example.org"]
    assert all("001234" in body[key] for key in ("html", "text"))


def test_brevo_delivery(configured, monkeypatch):
    monkeypatch.setenv("EMAIL_PROVIDER", "brevo")
    monkeypatch.setenv("BREVO_API_KEY", "test-brevo")
    monkeypatch.setenv("BREVO_FROM_EMAIL", "sender@example.org")
    sent = []

    def post(url, **kwargs):
        sent.append((url, kwargs))
        return codes.httpx.Response(201, request=codes.httpx.Request("POST", url))

    monkeypatch.setattr(codes.httpx, "post", post)
    codes.deliver("person@example.org", "register", "012345")
    url, options = sent[0]
    assert url == "https://api.brevo.com/v3/smtp/email"
    assert options["headers"] == {"api-key": "test-brevo"}
    body = options["json"]
    assert body["sender"]["email"] == "sender@example.org"
    assert body["to"] == [{"email": "person@example.org"}]
    assert all("012345" in body[key] for key in ("htmlContent", "textContent"))


def test_missing_brevo_settings_do_not_fall_back_to_resend(configured, monkeypatch):
    monkeypatch.setenv("EMAIL_PROVIDER", "brevo")
    monkeypatch.delenv("BREVO_API_KEY", raising=False)
    with pytest.raises(HTTPException) as exc:
        codes.delivery_config()
    assert exc.value.status_code == 503


def test_attempt_limit_and_expiry(monkeypatch):
    now = codes.utcnow_naive()
    monkeypatch.setattr(codes, "utcnow_naive", lambda: now)
    with Session(create_engine("sqlite://")) as db:
        db.execute(text("CREATE TABLE email_codes (mailbox text, purpose text, digest text, sent_at timestamp, attempts int)"))
        email = "test@example.org"
        db.execute(text("INSERT INTO email_codes VALUES (:mailbox, 'reset', :digest, :now, 0)"),
                   {"mailbox": codes.digest(email), "digest": codes.digest("reset:" + email + ":000123"), "now": now})
        db.commit()
        for _ in range(5):
            with pytest.raises(HTTPException):
                codes.consume(db, email, "reset", "000000")
        with pytest.raises(HTTPException):
            codes.consume(db, email, "reset", "000123")
        db.execute(text("UPDATE email_codes SET attempts = 0"))
        db.commit()
        now += timedelta(minutes=5)
        with pytest.raises(HTTPException):
            codes.consume(db, email, "reset", "000123")


@pytest.mark.skipif(not os.getenv("EMAIL_TEST_DATABASE_URL"), reason="Requires a disposable migrated PostgreSQL database")
def test_postgres_account_lifecycle(configured, monkeypatch):
    engine = create_engine(os.environ["EMAIL_TEST_DATABASE_URL"])
    @event.listens_for(engine, "connect")
    def runtime_role(connection, _):
        connection.execute("SET ROLE interview_app")
        connection.commit()

    def get_db():
        with database.SessionLocal(bind=engine) as db:
            yield db

    sent = []
    monkeypatch.setattr(codes, "deliver", lambda email, purpose, code: sent.append((purpose, code)))
    monkeypatch.setattr(main, "_rate_limiter", main.SlidingWindowLimiter())
    monkeypatch.setitem(main.app.dependency_overrides, database.get_db, get_db)
    email = uuid4().hex + "@example.org"
    account = {"email": email, "name": "Test", "password": "old-password"}
    with TestClient(main.app, base_url="https://localhost", headers={"Origin": "http://localhost:5173"}) as client:
        def post(path, **data):
            return client.post("/api/auth/" + path, json=data)

        assert post("register", **account).status_code == 400
        assert post("code", email=email, purpose="register").is_success
        assert post("code", email=email, purpose="register").is_success
        assert len(sent) == 1
        code = sent[0][1]
        assert post("register", **account, code=code).is_success
        assert post("register", **account, code=code).status_code == 400
        login = {"email": email, "password": account["password"]}
        assert post("login", **login).is_success
        assert client.get("/api/auth/me").is_success
        assert post("code", email=email, purpose="reset").is_success
        assert sent[-1][0] == "reset"
        reset = {"email": email, "password": "new-password", "code": sent[-1][1]}
        assert post("reset", **reset).is_success
        assert post("reset", **reset).status_code == 400
        assert client.get("/api/auth/me").status_code == 401
        assert post("login", **login).status_code == 401
        assert post("login", email=email, password=reset["password"]).is_success
    engine.dispose()
