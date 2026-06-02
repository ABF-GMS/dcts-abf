"""
Helpers for the inspector ↔ district mapping.

Reading: `get_inspector_district_ids(db, inspector_node_id)` returns the set
of district_ids the inspector currently covers. Used by every gate that
previously compared a firm's `district_id` to the inspector's single
`district_id` column.

Writing: `set_inspector_districts(...)` replaces the set, rejecting any
district already assigned to a different inspector.
"""
from __future__ import annotations

from collections.abc import Iterable

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from models.inspector_district import InspectorDistrict


async def get_inspector_district_ids(
    db: AsyncSession, inspector_node_id: str
) -> set[str]:
    """Return the set of district_ids covered by this inspector."""
    rows = await db.execute(
        select(InspectorDistrict.district_id).where(
            InspectorDistrict.inspector_node_id == inspector_node_id
        )
    )
    return {r for (r,) in rows.all()}


async def set_inspector_districts(
    db: AsyncSession,
    inspector_node_id: str,
    district_ids: Iterable[str],
    assigned_by_node_id: str | None,
) -> set[str]:
    """
    Replace the inspector's district assignments with the given set.

    Raises ValueError if any of the requested districts are currently
    held by a different inspector.

    Returns the resulting set of district_ids.
    """
    target = {d for d in district_ids if d}

    # Find any district already held by a different inspector.
    if target:
        conflicts = await db.execute(
            select(InspectorDistrict.district_id, InspectorDistrict.inspector_node_id)
            .where(InspectorDistrict.district_id.in_(target))
            .where(InspectorDistrict.inspector_node_id != inspector_node_id)
        )
        taken = conflicts.all()
        if taken:
            ids = ", ".join(d for d, _ in taken)
            raise ValueError(
                f"District(s) already assigned to another inspector: {ids}"
            )

    # Replace-set: delete current rows for this inspector that aren't in
    # the target, then add the missing ones.
    del_stmt = delete(InspectorDistrict).where(
        InspectorDistrict.inspector_node_id == inspector_node_id
    )
    if target:
        del_stmt = del_stmt.where(~InspectorDistrict.district_id.in_(target))
    await db.execute(del_stmt)

    existing = await get_inspector_district_ids(db, inspector_node_id)
    to_add = target - existing
    for district_id in to_add:
        db.add(
            InspectorDistrict(
                district_id=district_id,
                inspector_node_id=inspector_node_id,
                assigned_by_node_id=assigned_by_node_id,
            )
        )

    return target


async def add_inspector_district(
    db: AsyncSession,
    inspector_node_id: str,
    district_id: str,
    assigned_by_node_id: str | None,
) -> None:
    """
    Add a single district to an inspector. Raises ValueError if the
    district is already held by another inspector.
    """
    existing = await db.execute(
        select(InspectorDistrict).where(
            InspectorDistrict.district_id == district_id
        )
    )
    row = existing.scalar_one_or_none()
    if row is not None:
        if row.inspector_node_id == inspector_node_id:
            return
        raise ValueError(
            f"District {district_id} is already assigned to another inspector"
        )
    db.add(
        InspectorDistrict(
            district_id=district_id,
            inspector_node_id=inspector_node_id,
            assigned_by_node_id=assigned_by_node_id,
        )
    )
