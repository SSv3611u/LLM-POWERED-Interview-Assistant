from dotenv import load_dotenv
load_dotenv()

import io
from time import perf_counter
import logging
import os
import zipfile
import xml.etree.ElementTree as ET
from typing import List

import email_verification as verification
from fastapi import BackgroundTasks, Query, Depends, FastAPI, File, HTTPException, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pypdf import PdfReader
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session as DBSession

import interview_service
import models
import schemas
from auth import ACCESS_COOKIE_NAME, REFRESH_COOKIE_NAME, REFRESH_TOKEN_TTL, ACCESS_TOKEN_TTL, create_access_token, create_refresh_token, current_user, dummy_password_hash, hash_password, hash_refresh_token, new_refresh_expiry, utcnow_naive, verify_password
from database import get_db, set_user_scope
from groq_service import GroqServiceError
from security_controls import DailyUserQuota, SlidingWindowLimiter, client_address, request_policy

app = FastAPI(title="Interview Prep Assistant API", version="3.0.0")
logger = logging.getLogger("interview_api")
allow_origins = ["http://localhost:5173", "http://127.0.0.1:5173", "https://llm-powered-interview-preparation-a.vercel.app"] + [x.strip() for x in os.getenv("ALLOWED_ORIGINS", "").split(",") if x.strip()]
app.add_middleware(CORSMiddleware, allow_origins=allow_origins, allow_credentials=True, allow_methods=["*"], allow_headers=["*"])

_rate_limiter = SlidingWindowLimiter()
_daily_user_usage = DailyUserQuota()

def _enforce_daily_user_quota(user_id: int, bucket: str, limit: int):
    if not _daily_user_usage.consume(user_id, bucket, limit):
        raise HTTPException(status_code=429, detail="Your daily usage limit has been reached. Please try again tomorrow.")

@app.middleware("http")
async def rate_limit_requests(request: Request, call_next):
    if request.method in {"POST", "PUT", "PATCH", "DELETE"} and request.url.path.startswith("/api/"):
        origin = request.headers.get("origin")
        referer = request.headers.get("referer")
        request_origin = origin or (f"{request.url.scheme}://{request.url.netloc}" if not referer else None)
        if not request_origin and referer:
            from urllib.parse import urlsplit
            parsed_referer = urlsplit(referer)
            request_origin = f"{parsed_referer.scheme}://{parsed_referer.netloc}"
        if not request_origin or request_origin.rstrip("/") not in {value.rstrip("/") for value in allow_origins}:
            return JSONResponse(status_code=403, content={"detail": "Request origin is not allowed."})
    policy = request_policy(request.url.path, request.method)
    if policy:
        scope, limit, window = policy
        client_ip = client_address(request.headers.get("x-forwarded-for", ""), request.client.host if request.client else None)
        key = f"{scope}:{client_ip}"
        retry_after = _rate_limiter.check(key, limit, window)
        if retry_after is not None:
            return JSONResponse(status_code=429, content={"detail": "Too many requests. Please wait and try again."}, headers={"Retry-After": str(retry_after)})
    start = perf_counter()
    response = await call_next(request)
    response.headers["Server-Timing"] = f"app;dur={(perf_counter() - start) * 1000:.1f}"
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response

def _set_session_cookies(response: Response, user_id: int, session_id: int, refresh_token: str):
    secure = os.getenv("COOKIE_SECURE", "true").strip().lower() == "true"
    response.set_cookie(
        key=ACCESS_COOKIE_NAME,
        value=create_access_token(user_id, session_id),
        max_age=int(ACCESS_TOKEN_TTL.total_seconds()),
        httponly=True,
        secure=secure,
        samesite="lax",
        path="/api",
    )
    response.set_cookie(
        key=REFRESH_COOKIE_NAME,
        value=refresh_token,
        max_age=int(REFRESH_TOKEN_TTL.total_seconds()),
        httponly=True,
        secure=secure,
        samesite="lax",
        path="/api/auth",
    )

def _clear_session_cookies(response: Response):
    secure = os.getenv("COOKIE_SECURE", "true").strip().lower() == "true"
    response.delete_cookie(key=ACCESS_COOKIE_NAME, path="/api", httponly=True, secure=secure, samesite="lax")
    response.delete_cookie(key=REFRESH_COOKIE_NAME, path="/api/auth", httponly=True, secure=secure, samesite="lax")

def _issue_auth_session(response: Response, user_id: int, name: str, db: DBSession) -> schemas.AuthResponse:
    set_user_scope(db, user_id)
    refresh_token = create_refresh_token()
    auth_session = models.AuthSession(user_id=user_id, refresh_token_hash=hash_refresh_token(refresh_token), expires_at=new_refresh_expiry())
    db.add(auth_session)
    db.flush()
    session_id = auth_session.id
    db.commit()
    _set_session_cookies(response, user_id, session_id, refresh_token)
    return schemas.AuthResponse(name=name)

@app.exception_handler(GroqServiceError)
async def ai_error(_, exc): return JSONResponse(status_code=502, content={"success": False, "error": str(exc)})
@app.exception_handler(LookupError)
async def lookup_error(_, exc): return JSONResponse(status_code=404, content={"success": False, "error": str(exc)})
@app.exception_handler(ValueError)
async def value_error(_, exc): return JSONResponse(status_code=400, content={"success": False, "error": str(exc)})
@app.exception_handler(Exception)
async def unexpected_error(request: Request, exc):
    logger.exception("Unhandled request error path=%s", request.url.path)
    return JSONResponse(status_code=500, content={"success": False, "error": "The interview service could not process that response. Please try again."})

@app.get("/")
def home(): return {"message": "Interview Prep Assistant API", "status": "running", "version": "3.0.0"}
@app.get("/health")
def health(db: DBSession = Depends(get_db)):
    try:
        db.execute(text("SELECT 1"))
        return {"status": "healthy", "database": "connected"}
    except Exception as exc:
        logger.exception("Database health check failed")
        raise HTTPException(status_code=503, detail="Database is unavailable.") from exc

@app.get("/api/auth/options")
def auth_options():
    return {"emailVerification": verification.enabled()}


@app.post("/api/auth/code", response_model=schemas.RegisterResponse)
def request_email_code(request: schemas.EmailCodeRequest, tasks: BackgroundTasks, db: DBSession = Depends(get_db)):
    return verification.request_code(db, request.email.strip().lower(), request.purpose, tasks)


@app.post("/api/auth/reset", response_model=schemas.RegisterResponse)
def reset_password(request: schemas.PasswordResetRequest, db: DBSession = Depends(get_db)):
    return verification.reset_password(db, request.email.strip().lower(), request.code, request.password)


@app.post("/api/auth/register", response_model=schemas.RegisterResponse)
def register(request: schemas.RegisterRequest, db: DBSession = Depends(get_db)):
    email = request.email.strip().lower()
    verify = verification.enabled()
    if verify:
        verification.delivery_config()
        if not request.code:
            raise HTTPException(400, "Email verification is required. Refresh the page to request a code.")
        verification.consume(db, email, "register", request.code)
    try:
        uid = db.execute(
            text("SELECT public.create_auth_user(:name, :email, :password_hash)"),
            {"name": request.name.strip(), "email": email, "password_hash": hash_password(request.password)},
        ).scalar_one()
        if verify:
            verification.mark_verified(db, uid)
        db.commit()
    except IntegrityError:
        db.rollback()
        if verify:
            raise HTTPException(400, "Could not create this account. Try signing in or resetting your password.")
    if verify:
        return schemas.RegisterResponse(message="Email verified. Sign in to continue.")
    return schemas.RegisterResponse(message="If an account can be created with these details, it is ready. Sign in to continue.")


@app.post("/api/auth/login", response_model=schemas.AuthResponse)
def login(request: schemas.LoginRequest, response: Response, db: DBSession = Depends(get_db)):
    user_row = db.execute(text("SELECT id, name, password_hash FROM public.lookup_auth_user(:email)"), {"email": request.email.strip().lower()}).mappings().first()
    password_hash = user_row["password_hash"] if user_row else dummy_password_hash()
    password_valid = verify_password(request.password, password_hash)
    if not user_row or not password_valid: raise HTTPException(status_code=401, detail="Invalid email or password.")
    return _issue_auth_session(response, user_row["id"], user_row["name"], db)

@app.post("/api/auth/refresh", response_model=schemas.AuthResponse)
def refresh_session(request: Request, response: Response, db: DBSession = Depends(get_db)):
    raw_token = request.cookies.get(REFRESH_COOKIE_NAME)
    if not raw_token:
        _clear_session_cookies(response)
        raise HTTPException(status_code=401, detail="Sign in is required.")
    token_hash = hash_refresh_token(raw_token)
    row = db.execute(text("SELECT id, user_id, expires_at, revoked_at FROM public.lookup_refresh_session(:token_hash)"), {"token_hash": token_hash}).mappings().first()
    now = utcnow_naive()
    if not row or row["revoked_at"] is not None or row["expires_at"] <= now:
        _clear_session_cookies(response)
        raise HTTPException(status_code=401, detail="Your session has expired. Please sign in again.")
    set_user_scope(db, row["user_id"])
    auth_session = db.get(models.AuthSession, row["id"])
    user = db.get(models.User, row["user_id"])
    if not auth_session or not user or auth_session.revoked_at or auth_session.expires_at <= now:
        _clear_session_cookies(response)
        raise HTTPException(status_code=401, detail="Your session has expired. Please sign in again.")
    refresh_token = create_refresh_token()
    auth_session.refresh_token_hash = hash_refresh_token(refresh_token)
    auth_session.expires_at = new_refresh_expiry()
    user_id, session_id, name = user.id, auth_session.id, user.name
    db.commit()
    _set_session_cookies(response, user_id, session_id, refresh_token)
    return schemas.AuthResponse(name=name)

@app.post("/api/auth/logout")
def logout(request: Request, response: Response, db: DBSession = Depends(get_db)):
    raw_token = request.cookies.get(REFRESH_COOKIE_NAME)
    if raw_token:
        row = db.execute(text("SELECT id, user_id, expires_at, revoked_at FROM public.lookup_refresh_session(:token_hash)"), {"token_hash": hash_refresh_token(raw_token)}).mappings().first()
        if row and row["revoked_at"] is None:
            set_user_scope(db, row["user_id"])
            auth_session = db.get(models.AuthSession, row["id"])
            if auth_session:
                auth_session.revoked_at = utcnow_naive()
                db.commit()
    _clear_session_cookies(response)
    return {"success": True}

@app.get("/api/auth/me", response_model=schemas.AuthResponse)
def identity(user: models.User = Depends(current_user)):
    return {"name": user.name}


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
def transcribe_speech(file: UploadFile = File(...), db: DBSession = Depends(get_db), user: models.User = Depends(current_user)):
    _enforce_daily_user_quota(user.id, "speech", 50)
    db.rollback()
    content = file.file.read(20 * 1024 * 1024 + 1)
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
    _enforce_daily_user_quota(user.id, "llm", 40)
    user_id = user.id
    # Release the read transaction while waiting for the model. The next
    # transaction automatically restores the database user scope.
    db.rollback()
    return interview_service.create_session(db, request, user_id)

@app.get("/api/sessions", response_model=List[dict])
def session_history(limit: int | None = Query(None, ge=1, le=100), offset: int = Query(0, ge=0), db: DBSession = Depends(get_db), user: models.User = Depends(current_user)):
    return interview_service.history(db, user.id, limit, offset)


@app.get("/api/sessions/{session_id}/state")
def restore_session(session_id: int, db: DBSession = Depends(get_db), user: models.User = Depends(current_user)):
    return interview_service.restore(db, session_id, user.id)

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
    _enforce_daily_user_quota(user.id, "llm", 40)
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
