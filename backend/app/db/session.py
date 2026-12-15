from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from sqlalchemy.orm import sessionmaker

from app.core.config import settings


def _normalize_url(url: str) -> str:
    """Accept a plain libpq URL as well as SQLAlchemy's asyncpg form.

    Render's blueprint `connectionString` is `postgresql://user:pass@host/db`
    (no driver suffix), while local compose sets `postgresql+asyncpg://`.
    `DATABASE_SSL=true` appends `ssl=require` for stores that demand TLS;
    Render's private network accepts the connection as-is.
    """
    if url.startswith("postgresql://"):
        url = "postgresql+asyncpg://" + url[len("postgresql://"):]
    if settings.DATABASE_SSL and "ssl=" not in url:
        url += ("&" if "?" in url else "?") + "ssl=require"
    return url


engine = create_async_engine(
    _normalize_url(settings.DATABASE_URL), echo=False, pool_pre_ping=True
)

AsyncSessionLocal = sessionmaker(
    engine, class_=AsyncSession, expire_on_commit=False
)


async def get_db() -> AsyncSession:
    async with AsyncSessionLocal() as session:
        yield session