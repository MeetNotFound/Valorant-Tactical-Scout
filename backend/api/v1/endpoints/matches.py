from typing import List, Optional
from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func, and_

from app.db.session import get_db
from app.models.sql_models import Match, Game, Map
from app.schemas.api_schemas import MatchOut

router = APIRouter()


@router.get("", response_model=List[MatchOut])
async def list_matches(
    db: AsyncSession = Depends(get_db),
    tournament: Optional[str] = Query(None),
    map_id: Optional[str] = Query(None),
    limit: int = Query(50, le=200),
    offset: int = Query(0, ge=0),
):
    stmt = select(Match).outerjoin(Game, Match.match_id == Game.match_id).outerjoin(
        Map, Game.map_id == Map.map_id
    )

    if tournament:
        stmt = stmt.where(Match.tournament.ilike(f"%{tournament}%"))
    if map_id:
        stmt = stmt.where(Map.map_id.ilike(map_id))

    stmt = stmt.distinct().limit(limit).offset(offset)
    result = await db.execute(stmt)
    matches = result.scalars().all()
    return matches


@router.get("/{match_id}", response_model=MatchOut)
async def get_match(match_id: int, db: AsyncSession = Depends(get_db)):
    stmt = select(Match).where(Match.match_id == match_id)
    result = await db.execute(stmt)
    match = result.scalar_one_or_none()
    if not match:
        from fastapi import HTTPException
        raise HTTPException(status_code=404, detail="Match not found")
    return match