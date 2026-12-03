import pytest
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session

import database
import interview_service as service
import main
import models
import schemas


def test_workspace_round_trip(monkeypatch):
    engine = create_engine("sqlite://")
    database.Base.metadata.create_all(engine)
    queries = []
    event.listen(engine, "before_cursor_execute", lambda c, cur, sql, *args: queries.append(sql))
    with Session(engine, autoflush=False) as db:
        user = models.User(name="Alex", email="alex@example.com", password_hash="unused")
        db.add(user)
        db.commit()
        uid = user.id
        queries.clear()
        assert main.identity(user) == {"name": "Alex"}
        assert not queries
        assert service.profile(db, user).averageScore == 0

        def first(request):
            assert not db.in_transaction()
            return {"question": "Explain caching."}

        monkeypatch.setattr(service, "_first_question", first)
        request = schemas.CreateSessionRequest(targetRole="Engineer", techStack="Python", difficulty="Hard")
        older = main.create_session(request, db, user)
        created = main.create_session(request, db, user)
        sid = created["sessionId"]
        state = service.restore(db, sid, uid)
        assert state["currentQuestionId"] == created["firstQuestion"].id
        assert state["difficulty"] == "Hard"
        with pytest.raises(LookupError):
            service.restore(db, sid, uid + 1)

        def evaluate(*args):
            assert not db.in_transaction()
            return {"rubric": dict.fromkeys(["correctness", "depth", "communication", "relevance"], 8),
                    "nextQuestion": {"question": "Explain expiry."}}

        monkeypatch.setattr(service, "_ai_json", evaluate)
        feedback = service.submit_answer(db, sid, state["currentQuestionId"],
                                         schemas.SubmitAnswerRequest(answerText="Cache repeated reads."), uid)
        assert service.restore(db, sid, uid)["currentQuestionId"] == feedback.nextQuestion.id
        db.add(models.EvaluationRecord(answer_id=feedback.answerId, human_score=7))
        db.commit()
        queries.clear()
        page = service.history(db, uid, 1)
        assert len(queries) == 1
        assert page[0]["totalInterviews"] == 2 and page[0]["averageScore"] == 8
        assert service.history(db, uid, 1, 1)[0]["sessionId"] == older["sessionId"]
        assert service.profile(db, user).averageScore == 8
        assert service.evaluation_dashboard(db, uid).agreementRate == 100
        assert service.history(db, uid + 1) == []


def test_identity_uses_one_scoped_lookup_and_reapplies_scope_after_release(monkeypatch):
    from types import SimpleNamespace
    import auth

    engine = create_engine("sqlite://")
    scopes = []

    @event.listens_for(engine, "connect")
    def register_scope(connection, _):
        connection.create_function("set_config", 3, lambda key, uid, local: scopes.append(uid))

    database.Base.metadata.create_all(engine)
    with database.SessionLocal(bind=engine) as db:
        db.add(models.User(id=1, name="Alex", email="alex@example.com", password_hash="unused"))
        db.add(models.AuthSession(id=1, user_id=1, refresh_token_hash="unused",
                                  expires_at=auth.new_refresh_expiry()))
        db.commit()
        queries = []
        event.listen(engine, "before_cursor_execute", lambda c, cur, sql, *args: queries.append(sql))
        monkeypatch.setattr(auth, "read_access_token", lambda _: (1, 1))
        request = SimpleNamespace(cookies={auth.ACCESS_COOKIE_NAME: "test"})
        assert main.identity(auth.current_user(request, db)) == {"name": "Alex"}
        assert scopes == ["1"]
        assert len(queries) == 2
        assert "interview_sessions" not in queries[-1]
        db.rollback()
        service.history(db, 1, 5)
        assert scopes == ["1", "1"]
