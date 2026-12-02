import os

os.environ.setdefault("DATABASE_URL", "postgresql+psycopg://user:pass@localhost/test")
os.environ.setdefault("AUTH_SECRET", "test-only-secret-that-is-at-least-32-characters")

import interview_service


def test_rubric_weighting_is_server_determined():
    assert interview_service._rubric_score({"correctness": 10, "depth": 10, "communication": 10, "relevance": 10}) == 10
    assert interview_service._rubric_score({"correctness": 10, "depth": 0, "communication": 0, "relevance": 0}) == 4


def test_adaptive_difficulty_uses_rolling_scores():
    assert interview_service._next_difficulty([8, 8, 8]) == "Hard"
    assert interview_service._next_difficulty([3, 4, 4]) == "Easy"
    assert interview_service._next_difficulty([5, 7, 6]) == "Medium"


def test_ai_json_retries_invalid_response(monkeypatch):
    responses = iter(["not json", '{"question":"valid"}'])
    monkeypatch.setattr(interview_service.groq_service, "chat", lambda *_: next(responses))
    assert interview_service._ai_json("system", "prompt") == {"question": "valid"}


def test_ai_json_retries_structurally_incomplete_response(monkeypatch):
    responses = iter(['{"question":"  "}', '{"question":"valid"}'])
    monkeypatch.setattr(interview_service.groq_service, "chat", lambda *_: next(responses))
    assert interview_service._ai_json("system", "prompt", interview_service._validate_question_payload) == {"question": "valid"}


def test_json_rejects_non_object_response():
    try:
        interview_service._json('["unexpected"]')
    except ValueError as exc:
        assert "JSON object" in str(exc)
    else:
        raise AssertionError("Non-object JSON should be rejected")


def test_resume_only_session_request_is_valid():
    request = interview_service.schemas.CreateSessionRequest(
        resumeSummary="Built an inventory service using Python and PostgreSQL.",
    )
    assert request.targetRole is None
    assert request.techStack is None


def test_blank_optional_context_is_treated_as_resume_only():
    request = interview_service.schemas.CreateSessionRequest(
        targetRole="  ",
        techStack="   ",
        resumeSummary="Built an inventory service using Python and PostgreSQL.",
    )
    assert request.targetRole is None
    assert request.techStack is None


def test_resume_only_first_question_uses_resume_context(monkeypatch):
    request = interview_service.schemas.CreateSessionRequest(
        resumeSummary="Built an inventory service using Python and PostgreSQL.",
    )
    prompts = []
    monkeypatch.setattr(interview_service.groq_service, "chat", lambda _system, prompt: prompts.append(prompt) or '{"question":"How did you design the inventory service?"}')
    result = interview_service._first_question(request)
    assert "Built an inventory service using Python and PostgreSQL." in prompts[0]
    assert "Infer a suitable interview role from the résumé only" in prompts[0]
    assert "How did you design the inventory service?" == result["question"]
