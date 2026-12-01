"""Enforce per-user RLS and add scoped authentication lookup functions.

Revision ID: 20261201_a2
Revises: 20261201_a1
"""
from alembic import op

revision = "20261201_a2"
down_revision = "20261201_a1"
branch_labels = None
depends_on = None


def upgrade():
    # Keep the runtime role intentionally narrower than the migration/admin role.
    op.execute("REVOKE ALL ON TABLE public.users, public.interview_sessions, public.questions, public.answers, public.evaluation_records, public.auth_sessions FROM PUBLIC, anon, authenticated, interview_app")
    op.execute("REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated, interview_app")
    op.execute("GRANT SELECT, INSERT, UPDATE ON TABLE public.users, public.interview_sessions, public.questions, public.answers, public.evaluation_records, public.auth_sessions TO interview_app")
    op.execute("GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO interview_app")
    for table in ("users", "interview_sessions", "questions", "answers", "evaluation_records", "auth_sessions"):
        op.execute(f"ALTER TABLE public.{table} ENABLE ROW LEVEL SECURITY")
    op.execute("""CREATE OR REPLACE FUNCTION public.lookup_auth_user(p_email text)
RETURNS TABLE(id integer, name character varying, password_hash character varying)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $function$
  SELECT u.id, u.name, u.password_hash FROM public.users AS u WHERE u.email = p_email LIMIT 1
$function$""")
    op.execute("REVOKE ALL ON FUNCTION public.lookup_auth_user(text) FROM PUBLIC, anon, authenticated, service_role")
    op.execute("GRANT EXECUTE ON FUNCTION public.lookup_auth_user(text) TO interview_app")
    op.execute("""CREATE OR REPLACE FUNCTION public.create_auth_user(p_name text, p_email text, p_password_hash text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $function$
DECLARE created_user_id integer;
BEGIN
  INSERT INTO public.users (name, email, password_hash, created_at)
  VALUES (p_name, p_email, p_password_hash, pg_catalog.now())
  RETURNING id INTO created_user_id;
  RETURN created_user_id;
END
$function$""")
    op.execute("REVOKE ALL ON FUNCTION public.create_auth_user(text, text, text) FROM PUBLIC, anon, authenticated, service_role")
    op.execute("GRANT EXECUTE ON FUNCTION public.create_auth_user(text, text, text) TO interview_app")
    op.execute("""CREATE OR REPLACE FUNCTION public.lookup_refresh_session(p_token_hash text)
RETURNS TABLE(id integer, user_id integer, expires_at timestamp without time zone, revoked_at timestamp without time zone)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $function$
  SELECT s.id, s.user_id, s.expires_at, s.revoked_at FROM public.auth_sessions AS s WHERE s.refresh_token_hash = p_token_hash LIMIT 1
$function$""")
    op.execute("REVOKE ALL ON FUNCTION public.lookup_refresh_session(text) FROM PUBLIC, anon, authenticated, service_role")
    op.execute("GRANT EXECUTE ON FUNCTION public.lookup_refresh_session(text) TO interview_app")
    for table in ("users", "interview_sessions", "questions", "answers", "evaluation_records"):
        op.execute(f"DROP POLICY IF EXISTS interview_app_access ON public.{table}")
    policy_names = (
        "interview_app_users_select_own", "interview_app_users_insert", "interview_app_users_update_own",
        "interview_app_sessions_own", "interview_app_questions_own", "interview_app_answers_own",
        "interview_app_evaluations_own", "interview_app_auth_sessions_select_own",
        "interview_app_auth_sessions_insert", "interview_app_auth_sessions_update_own",
    )
    policy_tables = ("users", "users", "users", "interview_sessions", "questions", "answers", "evaluation_records", "auth_sessions", "auth_sessions", "auth_sessions")
    for policy, table in zip(policy_names, policy_tables):
        op.execute(f"DROP POLICY IF EXISTS {policy} ON public.{table}")
    op.execute("""CREATE POLICY interview_app_users_select_own ON public.users FOR SELECT TO interview_app
USING (id = NULLIF(current_setting('app.user_id', true), '')::integer)""")
    op.execute("CREATE POLICY interview_app_users_insert ON public.users FOR INSERT TO interview_app WITH CHECK (true)")
    op.execute("""CREATE POLICY interview_app_users_update_own ON public.users FOR UPDATE TO interview_app
USING (id = NULLIF(current_setting('app.user_id', true), '')::integer)
WITH CHECK (id = NULLIF(current_setting('app.user_id', true), '')::integer)""")
    op.execute("""CREATE POLICY interview_app_sessions_own ON public.interview_sessions FOR ALL TO interview_app
USING (user_id = NULLIF(current_setting('app.user_id', true), '')::integer)
WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::integer)""")
    op.execute("""CREATE POLICY interview_app_questions_own ON public.questions FOR ALL TO interview_app
USING (EXISTS (SELECT 1 FROM public.interview_sessions AS s WHERE s.id = questions.session_id AND s.user_id = NULLIF(current_setting('app.user_id', true), '')::integer))
WITH CHECK (EXISTS (SELECT 1 FROM public.interview_sessions AS s WHERE s.id = questions.session_id AND s.user_id = NULLIF(current_setting('app.user_id', true), '')::integer))""")
    op.execute("""CREATE POLICY interview_app_answers_own ON public.answers FOR ALL TO interview_app
USING (EXISTS (SELECT 1 FROM public.questions AS q JOIN public.interview_sessions AS s ON s.id = q.session_id WHERE q.id = answers.question_id AND s.user_id = NULLIF(current_setting('app.user_id', true), '')::integer))
WITH CHECK (EXISTS (SELECT 1 FROM public.questions AS q JOIN public.interview_sessions AS s ON s.id = q.session_id WHERE q.id = answers.question_id AND s.user_id = NULLIF(current_setting('app.user_id', true), '')::integer))""")
    op.execute("""CREATE POLICY interview_app_evaluations_own ON public.evaluation_records FOR ALL TO interview_app
USING (EXISTS (SELECT 1 FROM public.answers AS a JOIN public.questions AS q ON q.id = a.question_id JOIN public.interview_sessions AS s ON s.id = q.session_id WHERE a.id = evaluation_records.answer_id AND s.user_id = NULLIF(current_setting('app.user_id', true), '')::integer))
WITH CHECK (EXISTS (SELECT 1 FROM public.answers AS a JOIN public.questions AS q ON q.id = a.question_id JOIN public.interview_sessions AS s ON s.id = q.session_id WHERE a.id = evaluation_records.answer_id AND s.user_id = NULLIF(current_setting('app.user_id', true), '')::integer))""")
    op.execute("CREATE POLICY interview_app_auth_sessions_select_own ON public.auth_sessions FOR SELECT TO interview_app USING (user_id = NULLIF(current_setting('app.user_id', true), '')::integer)")
    op.execute("CREATE POLICY interview_app_auth_sessions_insert ON public.auth_sessions FOR INSERT TO interview_app WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::integer)")
    op.execute("""CREATE POLICY interview_app_auth_sessions_update_own ON public.auth_sessions FOR UPDATE TO interview_app
USING (user_id = NULLIF(current_setting('app.user_id', true), '')::integer)
WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::integer)""")
    op.execute("REVOKE DELETE ON TABLE public.users, public.interview_sessions, public.questions, public.answers, public.evaluation_records, public.auth_sessions FROM interview_app")


def downgrade():
    raise RuntimeError("This security migration must not be rolled back to unrestricted table access.")
