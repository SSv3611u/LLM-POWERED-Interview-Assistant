from security_controls import DailyUserQuota, SlidingWindowLimiter, client_address, request_policy
from database import engine, set_user_scope


def test_auth_limits_are_scoped_and_bounded():
    assert request_policy("/api/auth/login", "POST") == ("login", 10, 900)
    assert request_policy("/api/auth/login", "GET") is None


def test_limiter_expires_old_hits():
    limiter = SlidingWindowLimiter()
    assert limiter.check("login:ip", 2, 10, now=0) is None
    assert limiter.check("login:ip", 2, 10, now=1) is None
    assert limiter.check("login:ip", 2, 10, now=2) == 8
    assert limiter.check("login:ip", 2, 10, now=10) is None


def test_daily_quota_is_per_user_and_day():
    quota = DailyUserQuota()
    assert quota.consume(1, "llm", 1, day="2026-12-01")
    assert not quota.consume(1, "llm", 1, day="2026-12-01")
    assert quota.consume(2, "llm", 1, day="2026-12-01")
    assert quota.consume(1, "llm", 1, day="2026-12-02")


def test_forwarded_client_ip_uses_render_rightmost_address():
    assert client_address("198.51.100.1, 203.0.113.2", "127.0.0.1") == "203.0.113.2"


def test_user_scope_is_applied_immediately_to_an_open_transaction():
    class FakeSession:
        info = {}

        def in_transaction(self):
            return True

        def execute(self, statement, params):
            self.last_scope = params["user_id"]

    session = FakeSession()
    set_user_scope(session, 42)
    assert session.info["app_user_id"] == 42
    assert session.last_scope == "42"


def test_database_errors_hide_sql_parameter_values():
    assert engine.hide_parameters is True
