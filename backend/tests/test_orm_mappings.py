from sqlalchemy.orm import configure_mappers

from models.batch_registry import BatchRegistry


def test_mappers_configure_cleanly() -> None:
    configure_mappers()


def test_batch_registry_matches_migration_columns() -> None:
    columns = BatchRegistry.__table__.columns

    assert "manufacturer_id" in columns
    assert "node_id" not in columns
    assert columns["manufacturer_id"].foreign_keys
    assert {
        fk.target_fullname for fk in columns["manufacturer_id"].foreign_keys
    } == {"node_registry.node_id"}


def test_batch_registry_unique_constraint_matches_migration() -> None:
    constraint = next(
        constraint
        for constraint in BatchRegistry.__table__.constraints
        if constraint.name == "uq_batch_manufacturer_batchno"
    )

    assert [column.name for column in constraint.columns] == [
        "manufacturer_id",
        "batch_no",
    ]
