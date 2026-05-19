"""Notification creation helper — used by routers to fan out in-app alerts."""
import logging
import uuid
from datetime import UTC, datetime

from sqlalchemy.ext.asyncio import AsyncSession

from models.enums import NotificationKindEnum
from models.notification import Notification

logger = logging.getLogger(__name__)


async def notify(
    db: AsyncSession,
    *,
    node_id: str,
    kind: NotificationKindEnum,
    title: str,
    body: str,
    link: str | None = None,
    commit: bool = False,
) -> Notification:
    """Insert a notification for `node_id`.

    The caller decides whether to commit. Most call sites are already inside a
    transaction that commits the surrounding action (e.g. txn dispatch),
    so the default is `commit=False` to keep notification + action atomic.
    """
    n = Notification(
        notification_id=str(uuid.uuid4()),
        node_id=node_id,
        kind=kind,
        title=title[:200],
        body=body,
        link=link,
        is_read=False,
        created_at=datetime.now(UTC),
    )
    db.add(n)
    if commit:
        await db.commit()
    else:
        # Flush so the row gets a PK and is visible within the same txn,
        # but defer commit to the outer scope.
        await db.flush()
    logger.debug("notify[%s] node=%s kind=%s", n.notification_id, node_id, kind.value)
    return n
