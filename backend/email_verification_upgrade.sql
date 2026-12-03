BEGIN;
DO $check$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.alembic_version WHERE version_num = '20261201_a2') THEN
    RAISE EXCEPTION 'Expected migration 20261201_a2. Check the migration history before proceeding.';
  END IF;
END
$check$;

-- Running upgrade 20261201_a2 -> 20261203_a3

ALTER TABLE public.users ADD COLUMN email_verified_at timestamp without time zone;

CREATE TABLE public.email_codes (
        mailbox varchar(64) NOT NULL,
        purpose varchar(10) NOT NULL CHECK (purpose IN ('register', 'reset')),
        digest varchar(64) NOT NULL,
        sent_at timestamp without time zone NOT NULL,
        attempts integer NOT NULL DEFAULT 0,
        PRIMARY KEY (mailbox, purpose)
    );

REVOKE ALL ON public.email_codes FROM PUBLIC, anon, authenticated, interview_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.email_codes TO interview_app;

ALTER TABLE public.email_codes ENABLE ROW LEVEL SECURITY;

CREATE POLICY mailbox_scope ON public.email_codes FOR ALL TO interview_app
        USING (mailbox = current_setting('app.mailbox', true))
        WITH CHECK (mailbox = current_setting('app.mailbox', true));

UPDATE alembic_version SET version_num='20261203_a3' WHERE alembic_version.version_num = '20261201_a2';

COMMIT;
