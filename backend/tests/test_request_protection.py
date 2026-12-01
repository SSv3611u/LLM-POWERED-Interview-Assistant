from fastapi.testclient import TestClient

import main


def test_mutation_rejects_untrusted_origin():
    client = TestClient(main.app)
    response = client.post("/api/not-a-route", headers={"Origin": "https://attacker.example"})
    assert response.status_code == 403


def test_mutation_accepts_local_frontend_origin():
    client = TestClient(main.app)
    response = client.post("/api/not-a-route", headers={"Origin": "http://localhost:5173"})
    assert response.status_code == 404


def test_mutation_accepts_production_frontend_origin():
    client = TestClient(main.app)
    response = client.post("/api/not-a-route", headers={"Origin": "https://llm-powered-interview-preparation-a.vercel.app"})
    assert response.status_code == 404
