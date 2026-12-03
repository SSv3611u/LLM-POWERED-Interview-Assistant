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

## Email verification and password recovery

The rollout switch defaults to off so an existing deployment can continue serving sign-ins before the migration and sender are ready. While off, registration uses the original flow and password recovery is hidden.

1. Apply Alembic revision `20261203_a3` with the migration connection. Alternatively, if the current revision is `20261201_a2`, run [the equivalent SQL](backend/email_verification_upgrade.sql) once in the Supabase SQL Editor.
2. Configure one delivery provider on the Render backend. Keep keys out of frontend settings.
   - For Brevo, verify an individual sender and confirm transactional sending is active. Set `EMAIL_PROVIDER=brevo`, `BREVO_API_KEY` (API key, not SMTP credentials), and `BREVO_FROM_EMAIL` (the verified address). Brevo may rewrite free mailbox sender addresses.
   - For Resend, verify a sending domain and set `EMAIL_PROVIDER=resend`, `RESEND_API_KEY` and `RESEND_FROM_EMAIL`.
3. Set `EMAIL_VERIFICATION_ENABLED=true` on Render and deploy. Check that `GET /api/auth/options` reports true. Test delivery with a mailbox you control. Check Render logs and provider delivery events if mail does not arrive.

New accounts are created only after email confirmation when enabled. Existing users keep their passwords and can sign in normally. Their verification timestamp stays empty until they prove mailbox ownership through recovery. A reset revokes existing sessions. Codes expire after five minutes, allow five attempts, and can be replaced after 60 seconds. Delivery runs in a background task and the request response does not confirm delivery. Expired digests are unusable and replaced on the next request for that mailbox and purpose.

For the optional PostgreSQL integration test, point `EMAIL_TEST_DATABASE_URL` at a disposable migrated database with permission to switch to the interview_app role. The test creates a test account and simulates email delivery.
