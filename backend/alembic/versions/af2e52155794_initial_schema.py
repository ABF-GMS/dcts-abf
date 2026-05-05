"""initial_schema

Revision ID: af2e52155794
Revises:
Create Date: 2026-05-05
"""
from typing import Sequence, Union
from alembic import op

revision: str = "af2e52155794"
down_revision: Union[str, Sequence[str], None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Enums
    op.execute("CREATE TYPE node_type_enum AS ENUM ('MANUFACTURER','CF_AGENT','SUPER_STOCKIST','DISTRIBUTOR','WHOLESALER','RETAILER','HOSPITAL','INSPECTOR','ADMIN')")
    op.execute("CREATE TYPE node_status_enum AS ENUM ('PENDING','APPROVED','REJECTED','SUSPENDED')")
    op.execute("CREATE TYPE schedule_class_enum AS ENUM ('H','H1','X')")
    op.execute("CREATE TYPE txn_type_enum AS ENUM ('SALE','TRANSFER','RETURN','ADJUSTMENT')")
    op.execute("CREATE TYPE txn_status_enum AS ENUM ('INITIATED','CONFIRMED','REJECTED','COMPLETED')")
    op.execute("CREATE TYPE audit_action_enum AS ENUM ('CREATE','UPDATE','APPROVE','REJECT','SUSPEND','LOGIN','LOGOUT')")

    # node_registry
    op.execute("""
        CREATE TABLE node_registry (
            node_id             VARCHAR(50)          PRIMARY KEY,
            node_type           node_type_enum       NOT NULL,
            status              node_status_enum     NOT NULL DEFAULT 'PENDING',
            cognito_sub         VARCHAR(255)         UNIQUE,
            license_no          VARCHAR(100)         NOT NULL UNIQUE,
            xln_id              VARCHAR(100),
            gstin               VARCHAR(15),
            trade_name          VARCHAR(255)         NOT NULL,
            legal_name          VARCHAR(255)         NOT NULL,
            address             TEXT                 NOT NULL,
            district            VARCHAR(100)         NOT NULL,
            state               VARCHAR(100)         NOT NULL DEFAULT 'Punjab',
            pincode             VARCHAR(10)          NOT NULL,
            police_station      VARCHAR(100),
            contact_name        VARCHAR(255)         NOT NULL,
            contact_phone       VARCHAR(15)          NOT NULL,
            contact_email       VARCHAR(255)         NOT NULL,
            drug_license_doc    TEXT,
            gst_cert_doc        TEXT,
            approved_by         VARCHAR(50)          REFERENCES node_registry(node_id) ON DELETE SET NULL,
            approved_at         TIMESTAMPTZ,
            rejection_reason    TEXT,
            created_at          TIMESTAMPTZ          NOT NULL DEFAULT NOW(),
            updated_at          TIMESTAMPTZ          NOT NULL DEFAULT NOW()
        )
    """)
    op.execute("CREATE INDEX ix_node_registry_contact_email ON node_registry(contact_email)")
    op.execute("CREATE INDEX ix_node_registry_node_type     ON node_registry(node_type)")
    op.execute("CREATE INDEX ix_node_registry_status        ON node_registry(status)")

    # product_master
    op.execute("""
        CREATE TABLE product_master (
            drug_code       VARCHAR(20)          PRIMARY KEY,
            generic_name    VARCHAR(255)         NOT NULL,
            brand_name      VARCHAR(255),
            formulation     VARCHAR(100),
            strength        VARCHAR(100),
            pack_size       VARCHAR(50),
            schedule_class  schedule_class_enum  NOT NULL,
            controlled_flag BOOLEAN              NOT NULL DEFAULT TRUE,
            created_at      TIMESTAMPTZ          NOT NULL DEFAULT NOW(),
            updated_at      TIMESTAMPTZ          NOT NULL DEFAULT NOW()
        )
    """)

    # batch_registry
    op.execute("""
        CREATE TABLE batch_registry (
            batch_id        VARCHAR(36)  PRIMARY KEY,
            manufacturer_id VARCHAR(50)  NOT NULL REFERENCES node_registry(node_id) ON DELETE RESTRICT,
            drug_code       VARCHAR(20)  NOT NULL REFERENCES product_master(drug_code) ON DELETE RESTRICT,
            brand_name      VARCHAR(255),
            batch_no        VARCHAR(100) NOT NULL,
            mfg_date        DATE         NOT NULL,
            expiry_date     DATE         NOT NULL,
            qty_produced    INTEGER      NOT NULL,
            qty_released    INTEGER      NOT NULL,
            qty_destroyed   INTEGER      NOT NULL DEFAULT 0,
            created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
            updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
            CONSTRAINT uq_batch_manufacturer_batchno UNIQUE (manufacturer_id, batch_no)
        )
    """)
    op.execute("CREATE INDEX ix_batch_registry_drug_code   ON batch_registry(drug_code)")
    op.execute("CREATE INDEX ix_batch_registry_expiry_date ON batch_registry(expiry_date)")

    # transaction_log
    op.execute("""
        CREATE TABLE transaction_log (
            txn_id            VARCHAR(36)     PRIMARY KEY,
            from_node_id      VARCHAR(50)     NOT NULL REFERENCES node_registry(node_id) ON DELETE RESTRICT,
            to_node_id        VARCHAR(50)     NOT NULL REFERENCES node_registry(node_id) ON DELETE RESTRICT,
            batch_id          VARCHAR(36)     NOT NULL REFERENCES batch_registry(batch_id) ON DELETE RESTRICT,
            drug_code         VARCHAR(20)     NOT NULL REFERENCES product_master(drug_code) ON DELETE RESTRICT,
            qty               INTEGER         NOT NULL,
            invoice_no        VARCHAR(100)    NOT NULL,
            invoice_date      DATE            NOT NULL,
            challan_ref       VARCHAR(100),
            txn_type          txn_type_enum   NOT NULL,
            status            txn_status_enum NOT NULL DEFAULT 'INITIATED',
            original_txn_id   VARCHAR(36)     REFERENCES transaction_log(txn_id) ON DELETE RESTRICT,
            adjustment_reason TEXT,
            logged_by         VARCHAR(50)     NOT NULL REFERENCES node_registry(node_id) ON DELETE RESTRICT,
            logged_at         TIMESTAMPTZ     NOT NULL,
            confirmed_by      VARCHAR(50)     REFERENCES node_registry(node_id) ON DELETE RESTRICT,
            confirmed_at      TIMESTAMPTZ,
            ip_address        INET            NOT NULL,
            CONSTRAINT chk_txn_different_nodes CHECK (from_node_id <> to_node_id),
            CONSTRAINT chk_adjustment_ref     CHECK (txn_type <> 'ADJUSTMENT' OR original_txn_id IS NOT NULL)
        )
    """)
    op.execute("CREATE INDEX ix_txn_log_from_node ON transaction_log(from_node_id)")
    op.execute("CREATE INDEX ix_txn_log_to_node   ON transaction_log(to_node_id)")
    op.execute("CREATE INDEX ix_txn_log_batch     ON transaction_log(batch_id)")
    op.execute("CREATE INDEX ix_txn_log_logged_at ON transaction_log(logged_at)")

    # stock_ledger
    op.execute("""
        CREATE TABLE stock_ledger (
            ledger_id   VARCHAR(36)  PRIMARY KEY,
            node_id     VARCHAR(50)  NOT NULL REFERENCES node_registry(node_id) ON DELETE RESTRICT,
            batch_id    VARCHAR(36)  NOT NULL REFERENCES batch_registry(batch_id) ON DELETE RESTRICT,
            drug_code   VARCHAR(20)  NOT NULL REFERENCES product_master(drug_code) ON DELETE RESTRICT,
            qty_in_hand INTEGER      NOT NULL DEFAULT 0,
            last_txn_id VARCHAR(36)  REFERENCES transaction_log(txn_id) ON DELETE RESTRICT,
            updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
            CONSTRAINT uq_stock_ledger_node_batch UNIQUE (node_id, batch_id),
            CONSTRAINT chk_stock_non_negative     CHECK (qty_in_hand >= 0)
        )
    """)
    op.execute("CREATE INDEX ix_stock_ledger_node_drug ON stock_ledger(node_id, drug_code)")

    # audit_log
    op.execute("""
        CREATE TABLE audit_log (
            log_id      VARCHAR(36)        PRIMARY KEY,
            node_id     VARCHAR(50)        NOT NULL REFERENCES node_registry(node_id) ON DELETE RESTRICT,
            action      audit_action_enum  NOT NULL,
            entity_type VARCHAR(50)        NOT NULL,
            entity_id   VARCHAR(100)       NOT NULL,
            old_value   JSONB,
            new_value   JSONB,
            ip_address  INET               NOT NULL,
            user_agent  TEXT,
            logged_at   TIMESTAMPTZ        NOT NULL
        )
    """)
    op.execute("CREATE INDEX ix_audit_log_node_id   ON audit_log(node_id)")
    op.execute("CREATE INDEX ix_audit_log_entity    ON audit_log(entity_type, entity_id)")
    op.execute("CREATE INDEX ix_audit_log_logged_at ON audit_log(logged_at)")

    # Immutability trigger function
    op.execute("""
        CREATE OR REPLACE FUNCTION fn_block_mutation()
        RETURNS TRIGGER LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION 'Mutations are not permitted on this table (immutable record)';
        END;
        $$
    """)
    op.execute("""
        CREATE TRIGGER trg_transaction_log_immutable
            BEFORE UPDATE OR DELETE ON transaction_log
            FOR EACH ROW EXECUTE FUNCTION fn_block_mutation()
    """)
    op.execute("""
        CREATE TRIGGER trg_audit_log_immutable
            BEFORE UPDATE OR DELETE ON audit_log
            FOR EACH ROW EXECUTE FUNCTION fn_block_mutation()
    """)


def downgrade() -> None:
    op.execute("DROP TRIGGER IF EXISTS trg_transaction_log_immutable ON transaction_log")
    op.execute("DROP TRIGGER IF EXISTS trg_audit_log_immutable ON audit_log")
    op.execute("DROP FUNCTION IF EXISTS fn_block_mutation()")
    op.execute("DROP TABLE IF EXISTS audit_log")
    op.execute("DROP TABLE IF EXISTS stock_ledger")
    op.execute("DROP TABLE IF EXISTS transaction_log")
    op.execute("DROP TABLE IF EXISTS batch_registry")
    op.execute("DROP TABLE IF EXISTS product_master")
    op.execute("DROP TABLE IF EXISTS node_registry")
    op.execute("DROP TYPE IF EXISTS audit_action_enum")
    op.execute("DROP TYPE IF EXISTS txn_status_enum")
    op.execute("DROP TYPE IF EXISTS txn_type_enum")
    op.execute("DROP TYPE IF EXISTS schedule_class_enum")
    op.execute("DROP TYPE IF EXISTS node_status_enum")
    op.execute("DROP TYPE IF EXISTS node_type_enum")
