import sqlalchemy as sa
from alembic import op

revision = "002"
down_revision = "001"


def upgrade():
    op.create_table(
        "turns",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("run", sa.String(36), unique=True, nullable=False),
        sa.Column("owner", sa.String(64), nullable=False),
        sa.Column("thread", sa.String(64), nullable=False),
        sa.Column("documents", sa.Text, nullable=False),
        sa.Column("question", sa.Text, nullable=False),
        sa.Column("result", sa.JSON, nullable=False),
    )
    op.create_index("ix_turns_owner", "turns", ["owner"])
    op.create_index("ix_turns_thread", "turns", ["thread"])


def downgrade():
    op.drop_table("turns")
