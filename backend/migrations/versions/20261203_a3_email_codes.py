"""Email verification and password recovery."""
from alembic import op

revision = "20261203_a3"
down_revision = "20261201_a2"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("ALTER TABLE public.users ADD COLUMN email_verified_at timestamp without time zone")
    op.execute("""CREATE TABLE public.email_codes (
        mailbox varchar(64) NOT NULL,
        purpose varchar(10) NOT NULL CHECK (purpose IN ('register', 'reset')),
        digest varchar(64) NOT NULL,
        sent_at timestamp without time zone NOT NULL,
        attempts integer NOT NULL DEFAULT 0,
        PRIMARY KEY (mailbox, purpose)
    )""")
    op.execute("REVOKE ALL ON public.email_codes FROM PUBLIC, anon, authenticated, interview_app")
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON public.email_codes TO interview_app")
    op.execute("ALTER TABLE public.email_codes ENABLE ROW LEVEL SECURITY")
    op.execute("""CREATE POLICY mailbox_scope ON public.email_codes FOR ALL TO interview_app
        USING (mailbox = current_setting('app.mailbox', true))
        WITH CHECK (mailbox = current_setting('app.mailbox', true))""")


def downgrade():
    op.execute("DROP TABLE public.email_codes")
    op.execute("ALTER TABLE public.users DROP COLUMN email_verified_at")
