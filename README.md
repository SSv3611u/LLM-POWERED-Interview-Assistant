# Interview Prep Assistant

Role-specific interview practice with resume-based questions, AI feedback, answer playback, skill-gap practice plans, and account-based interview history.

## Stack

- React and Vite frontend
- FastAPI backend with SQLAlchemy
- Supabase PostgreSQL
- Groq API for question generation, answer feedback, and recorded speech transcription

## Local setup

### Backend

```powershell
cd backend
py -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
```

Set `DATABASE_URL`, `GROQ_API_KEY`, and a random `AUTH_SECRET` of at least 32 characters in `backend/.env`. The database URL must use the Supabase PostgreSQL connection. `COOKIE_SECURE=false` is only for local HTTP development. Keep `.env` private.

Use a Supabase admin/migration connection for schema changes. Set `MIGRATION_DATABASE_URL` and run `alembic upgrade head` from `backend`; the application runtime connection should be the restricted `interview_app` role. Do not run migrations using that runtime role.

Start the API:

```powershell
uvicorn main:app --reload
```

### Frontend

```powershell
cd frontend
npm install
npm run dev
```

Vite proxies `/api` to `http://127.0.0.1:8000`. For production, configure the Vercel rewrite and set the Render `ALLOWED_ORIGINS` to the frontend origin. Browser speech recognition depends on browser support and its speech service; recorded transcription uses the backend and Groq.

## Security and operations

- Authentication uses short-lived HS256 access JWTs plus rotating, opaque refresh tokens in HttpOnly cookies.
- Cookies use `Secure` in production, and API mutations enforce allowed origins.
- Supabase row-level security scopes application records to the signed-in user. Runtime access is intentionally limited; migration DDL requires a separate admin connection.
- Request limits and daily quotas are process-local. Use a shared store such as Redis before running multiple backend instances.
- Resume text, answer text, and audio recordings are sent to Groq for the features requested. Do not upload sensitive information that is not needed for interview practice.
- Health check: `GET /health` verifies database connectivity.

## Checks

From the repository root:

```powershell
python -m pytest backend/tests
python -m compileall -q backend
cd frontend
npm run build
```

## Deployment

Render hosts the backend and Vercel hosts the frontend. Configure `DATABASE_URL`, `GROQ_API_KEY`, `AUTH_SECRET`, `COOKIE_SECURE=true`, and `ALLOWED_ORIGINS` in Render. Apply Alembic migrations separately with an admin connection before deploying schema changes. Never put admin/database credentials or provider secrets in frontend variables.
