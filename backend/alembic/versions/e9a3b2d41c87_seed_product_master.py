"""seed product_master with 21 notified molecules

Revision ID: e9a3b2d41c87
Revises: d8f2a1c93b50
Create Date: 2026-05-06
"""
from alembic import op
import sqlalchemy as sa

revision = "e9a3b2d41c87"
down_revision = "d8f2a1c93b50"
branch_labels = None
depends_on = None

# (drug_code, generic_name, formulation, strength, pack_size, schedule_class)
# Schedule X: Buprenorphine, Pentazocine, Codeine — per SRS §1.1
# Schedule H1: Tapentadol, Tramadol — strong opioid-like analgesics
# All others: Schedule H
MOLECULES = [
    ("MOL-001", "Pregabalin",           "Tablet",             "300 mg",    "10s",  "H"),
    ("MOL-002", "Gabapentin",           "Tablet",             "400 mg",    "10s",  "H"),
    ("MOL-003", "Dicyclomine",          "Tablet",             "10 mg",     "10s",  "H"),
    ("MOL-004", "Tapentadol",           "Tablet",             "50 mg",     "10s",  "H1"),
    ("MOL-005", "Zopiclone",            "Tablet",             "7.5 mg",    "10s",  "H"),
    ("MOL-006", "Flupentixol",          "Tablet",             "0.5 mg",    "10s",  "H"),
    ("MOL-007", "Carisoprodol",         "Tablet",             "350 mg",    "10s",  "H"),
    ("MOL-008", "Lorazepam",            "Tablet",             "1 mg",      "10s",  "H"),
    ("MOL-009", "Zolpidem",             "Tablet",             "10 mg",     "10s",  "H"),
    ("MOL-010", "Chlordiazepoxide",     "Tablet",             "10 mg",     "10s",  "H"),
    ("MOL-011", "Etizolam",             "Tablet",             "0.5 mg",    "10s",  "H"),
    ("MOL-012", "Alprazolam",           "Tablet",             "0.25 mg",   "10s",  "H"),
    ("MOL-013", "Clonazepam",           "Tablet",             "0.5 mg",    "10s",  "H"),
    ("MOL-014", "Tramadol",             "Tablet",             "50 mg",     "10s",  "H1"),
    ("MOL-015", "Diazepam",             "Tablet",             "5 mg",      "10s",  "H"),
    ("MOL-016", "Buprenorphine",        "Tablet (Sublingual)", "0.4 mg",   "10s",  "X"),
    ("MOL-017", "Diphenoxylate",        "Tablet",             "2.5 mg",    "20s",  "H"),
    ("MOL-018", "Pentazocine",          "Injection",          "30 mg/ml",  "2 ml", "X"),
    ("MOL-019", "Nitrazepam",           "Tablet",             "5 mg",      "10s",  "H"),
    ("MOL-020", "Dextropropoxyphene",   "Capsule",            "65 mg",     "10s",  "H"),
    ("MOL-021", "Codeine",              "Tablet",             "30 mg",     "10s",  "X"),
]


def upgrade() -> None:
    conn = op.get_bind()
    conn.execute(
        sa.text("""
            INSERT INTO product_master
                (drug_code, generic_name, formulation, strength, pack_size,
                 schedule_class, controlled_flag, created_at, updated_at)
            VALUES
                (:drug_code, :generic_name, :formulation, :strength, :pack_size,
                 CAST(:schedule_class AS schedule_class_enum), true, NOW(), NOW())
            ON CONFLICT (drug_code) DO NOTHING
        """),
        [
            {
                "drug_code": drug_code,
                "generic_name": generic_name,
                "formulation": formulation,
                "strength": strength,
                "pack_size": pack_size,
                "schedule_class": schedule_class,
            }
            for drug_code, generic_name, formulation, strength, pack_size, schedule_class
            in MOLECULES
        ],
    )


def downgrade() -> None:
    conn = op.get_bind()
    codes = [m[0] for m in MOLECULES]
    conn.execute(
        sa.text("DELETE FROM product_master WHERE drug_code = ANY(:codes)"),
        {"codes": codes},
    )
