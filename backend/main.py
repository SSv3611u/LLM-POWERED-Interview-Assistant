from dotenv import load_dotenv
load_dotenv()

import io
import os
import time
import zipfile
import xml.etree.ElementTree as ET
from collections import deque
from typing import List

from fastapi import Depends, FastAPI, File, HTTPException, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pypdf import PdfReader
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session as DBSession

import interview_service
import models
import schemas
from auth import AUTH_COOKIE_NAME, create_token, current_user, hash_password, verify_password
from database import Base, engine, get_db
from grok_service import GroqServiceError

Base.metadata.create_all(bind=engine)
app = FastAPI(title="Interview Prep Assistant API", version="3.0.0")
allow_origins = ["http://localhost:5173", "http://127.0.0.1:5173"] + [x.strip() for x in os.getenv("ALLOWED_ORIGINS", "").split(",") if x.strip()]
app.add_middleware(CORSMiddleware, allow_origins=allow_origins, allow_credentials=True, allow_methods=["*"], allow_headers=["*"])

_rate_buckets: dict[str, deque[float]] = {}
_request_count = 0

def _rate_policy(path: str, method: str):
    if method != "POST" or not path.startswith("/api/"):
        return None
    if path == "/api/auth/login": return "login", 10, 900
    if path == "/api/auth/register": return "register", 5, 3600
    if path == "/api/sessions": return "session-create", 10, 3600
    if path == "/api/resume/extract": return "resume", 20, 3600
    if path == "/api/speech/transcribe": return "transcribe", 20, 3600
    if path.endswith("/answers"): return "answer-evaluation", 30, 3600
    return "api", 120, 60

@app.middleware("http")
async def rate_limit_requests(request: Request, call_next):
    global _request_count
    policy = _rate_policy(request.url.path, request.method)
    if policy:
        scope, limit, window = policy
        forwarded = request.headers.get("x-forwarded-for", "")
        client_ip = forwarded.split(",")[-1].strip() if forwarded else ""
        client_ip = client_ip or (request.client.host if request.client else "unknown")
        key = f"{scope}:{client_ip}"
        now = time.monotonic()
        hits = _rate_buckets.setdefault(key, deque())
        while hits and now - hits[0] >= window:
            hits.popleft()
        if len(hits) >= limit:
            retry_after = max(1, int(window - (now - hits[0])))
            return JSONResponse(status_code=429, content={"detail": "Too many requests. Please wait and try again."}, headers={"Retry-After": str(retry_after)})
        hits.append(now)
        _request_count += 1
        if _request_count % 1000 == 0:
            for bucket_key, bucket_hits in list(_rate_buckets.items()):
                if not bucket_hits or now - bucket_hits[-1] > 3600:
                    _rate_buckets.pop(bucket_key, None)
    return await call_next(request)

def _issue_auth_cookie(response: Response, user: models.User) -> schemas.AuthResponse:
    response.set_cookie(
        key=AUTH_COOKIE_NAME,
        value=create_token(user.id),
        max_age=12 * 60 * 60,
        httponly=True,
        secure=os.getenv("COOKIE_SECURE", "true").strip().lower() == "true",
        samesite="lax",
        path="/",
    )
    return schemas.AuthResponse(name=user.name)

@app.exception_handler(GroqServiceError)
async def ai_error(_, exc): return JSONResponse(status_code=502, content={"success": False, "error": str(exc)})
@app.exception_handler(LookupError)
async def lookup_error(_, exc): return JSONResponse(status_code=404, content={"success": False, "error": str(exc)})
@app.exception_handler(ValueError)
async def value_error(_, exc): return JSONResponse(status_code=400, content={"success": False, "error": str(exc)})
@app.exception_handler(Exception)
async def unexpected_error(_, exc):
    return JSONResponse(status_code=500, content={"success": False, "error": "The interview service could not process that response. Please try again."})

@app.get("/")
def home(): return {"message": "Interview Prep Assistant API", "status": "running", "version": "3.0.0"}
@app.get("/health")
def health(): return {"status": "healthy"}

@app.post("/api/auth/register", response_model=schemas.AuthResponse)
def register(request: schemas.RegisterRequest, response: Response, db: DBSession = Depends(get_db)):
    email = request.email.strip().lower()
    user = models.User(name=request.name.strip(), email=email, password_hash=hash_password(request.password))
    try:
        db.add(user); db.commit(); db.refresh(user)
    except IntegrityError as exc:
        db.rollback()
        raise ValueError("An account already exists for this email.") from exc
    return _issue_auth_cookie(response, user)

@app.post("/api/auth/login", response_model=schemas.AuthResponse)
def login(request: schemas.LoginRequest, response: Response, db: DBSession = Depends(get_db)):
    user_row = db.execute(text("SELECT id, name, password_hash FROM public.lookup_auth_user(:email)"), {"email": request.email.strip().lower()}).mappings().first()
    if not user_row or not verify_password(request.password, user_row["password_hash"]): raise HTTPException(status_code=401, detail="Invalid email or password.")
    return _issue_auth_cookie(response, models.User(id=user_row["id"], name=user_row["name"]))

@app.post("/api/auth/logout")
def logout(response: Response):
    response.delete_cookie(key=AUTH_COOKIE_NAME, path="/", httponly=True, secure=os.getenv("COOKIE_SECURE", "true").strip().lower() == "true", samesite="lax")
    return {"success": True}

@app.get("/api/profile", response_model=schemas.ProfileResponse)
def get_profile(db: DBSession = Depends(get_db), user: models.User = Depends(current_user)):
    return interview_service.profile(db, user)

@app.put("/api/profile", response_model=schemas.ProfileResponse)
def update_profile(request: schemas.UpdateProfileRequest, db: DBSession = Depends(get_db), user: models.User = Depends(current_user)):
    user.name = request.name.strip()
    db.commit()
    db.refresh(user)
    return interview_service.profile(db, user)

@app.post("/api/resume/extract")
async def extract_resume(file: UploadFile = File(...), user: models.User = Depends(current_user)):
    filename = (file.filename or "").lower()
    extension = os.path.splitext(filename)[1]
    if extension not in {".pdf", ".docx"}:
        raise HTTPException(status_code=400, detail="Upload a PDF or Word document (.docx). Legacy .doc files are not supported; save them as .docx first.")
    content = await file.read()
    if len(content) > 5 * 1024 * 1024: raise HTTPException(status_code=400, detail="Resume must be 5 MB or smaller.")
    if not content: raise HTTPException(status_code=400, detail="The uploaded resume is empty.")
    try:
        if extension == ".pdf":
            text = "\n".join((page.extract_text() or "") for page in PdfReader(io.BytesIO(content)).pages).strip()
        else:
            with zipfile.ZipFile(io.BytesIO(content)) as docx:
                info = docx.getinfo("word/document.xml")
                if info.file_size > 20 * 1024 * 1024:
                    raise HTTPException(status_code=400, detail="The Word document contains too much uncompressed data.")
                root = ET.fromstring(docx.read("word/document.xml"))
            ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
            paragraphs = []
            for paragraph in root.findall(".//w:p", ns):
                value = "".join(node.text or "" for node in paragraph.findall(".//w:t", ns)).strip()
                if value: paragraphs.append(value)
            text = "\n".join(paragraphs).strip()
    except HTTPException:
        raise
    except Exception as exc:
        kind = "PDF" if extension == ".pdf" else "Word document"
        raise HTTPException(status_code=400, detail=f"The {kind} could not be read. Make sure it is a valid, unprotected file.") from exc
    if not text:
        detail = "No selectable text was found in this PDF." if extension == ".pdf" else "No readable text was found in this Word document."
        raise HTTPException(status_code=400, detail=detail)
    return {"text": text[:12000]}

@app.post("/api/speech/transcribe")
async def transcribe_speech(file: UploadFile = File(...), user: models.User = Depends(current_user)):
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="No audio was recorded.")
    if len(content) > 20 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Recording is too large. Keep it under 20 MB.")
    key = os.getenv("GROQ_API_KEY")
    if not key:
        raise HTTPException(status_code=503, detail="Speech transcription is not configured. Type your answer instead.")
    import httpx
    try:
        response = httpx.post(
            "https://api.groq.com/openai/v1/audio/transcriptions",
            headers={"Authorization": f"Bearer {key}"},
            data={
                "model": "whisper-large-v3-turbo",
                "response_format": "verbose_json",
                "prompt": "Transcribe only words clearly spoken in this interview answer. Do not add greetings, acknowledgements, or guessed words. Return an empty transcript when there is no intelligible speech.",
            },
            files={"file": (file.filename or "answer.webm", content, file.content_type or "audio/webm")},
            timeout=httpx.Timeout(30.0, connect=8.0),
        )
        response.raise_for_status()
        result = response.json()
        segments = result.get("segments") or []
        # Whisper can invent common phrases for silence or microphone noise.
        if segments and all(
            segment.get("no_speech_prob", 0) >= 0.6
            or segment.get("avg_logprob", 0) < -1.2
            for segment in segments
        ):
            return {"text": ""}
        return {"text": result.get("text", "")}
    except httpx.HTTPStatusError as exc:
        raise HTTPException(status_code=502, detail="Speech transcription service rejected the recording. You can type your answer instead.") from exc
    except httpx.RequestError as exc:
        raise HTTPException(status_code=502, detail="Speech transcription service is temporarily unreachable. You can type your answer instead.") from exc

@app.post("/api/sessions")
def create_session(request: schemas.CreateSessionRequest, db: DBSession = Depends(get_db), user: models.User = Depends(current_user)):
    session = interview_service.create_session(db, request, user.id)
    return {"success": True, "sessionId": session.id}

@app.get("/api/sessions", response_model=List[dict])
def session_history(db: DBSession = Depends(get_db), user: models.User = Depends(current_user)):
    return interview_service.history(db, user.id)

@app.get("/api/sessions/{session_id}/questions", response_model=List[schemas.QuestionResponse])
def get_questions(session_id: int, db: DBSession = Depends(get_db), user: models.User = Depends(current_user)):
    return [interview_service._question_response(q) for q in interview_service.get_questions(db, session_id, user.id)]

@app.get("/api/sessions/{session_id}/resume")
def resume_session(session_id: int, db: DBSession = Depends(get_db), user: models.User = Depends(current_user)):
    question = interview_service.resume_session(db, session_id, user.id)
    if question is None:
        return {"completed": True, "currentQuestionId": None}
    return {"completed": False, "currentQuestionId": question.id}

@app.post("/api/sessions/{session_id}/questions/{question_id}/answers", response_model=schemas.FeedbackResponse)
def submit_answer(session_id: int, question_id: int, request: schemas.SubmitAnswerRequest, db: DBSession = Depends(get_db), user: models.User = Depends(current_user)):
    return interview_service.submit_answer(db, session_id, question_id, request, user.id)

@app.get("/api/sessions/{session_id}/summary", response_model=schemas.SessionSummaryResponse)
def get_summary(session_id: int, db: DBSession = Depends(get_db), user: models.User = Depends(current_user)):
    return interview_service.get_summary(db, session_id, user.id)

@app.post("/api/evaluations")
def human_review(request: schemas.HumanReviewRequest, db: DBSession = Depends(get_db), user: models.User = Depends(current_user)):
    interview_service.save_human_review(db, user.id, request)
    return {"success": True}

@app.get("/api/evaluations/dashboard", response_model=schemas.EvaluationDashboard)
def evaluation_dashboard(db: DBSession = Depends(get_db), user: models.User = Depends(current_user)):
    return interview_service.evaluation_dashboard(db, user.id)
