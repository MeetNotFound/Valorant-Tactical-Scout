from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func

from app.db.session import get_db
from app.models.sql_models import Match, Game, Map, Agent, Round
from app.schemas.api_schemas import EvidenceOut

router = APIRouter()


@router.get("", response_model=EvidenceOut)
async def get_evidence(db: AsyncSession = Depends(get_db)):
    matches_stmt = select(func.count(func.distinct(Match.match_id)))
    matches_result = await db.execute(matches_stmt)
    total_matches = matches_result.scalar() or 0

    # rounds, not games: the panel claims "rounds analyzed"
    rounds_stmt = select(func.count()).select_from(Round)
    rounds_result = await db.execute(rounds_stmt)
    total_games = rounds_result.scalar() or 0

    agents_stmt = select(func.count(func.distinct(Agent.agent_id)))
    agents_result = await db.execute(agents_stmt)
    total_agents = agents_result.scalar() or 0

    maps_stmt = select(Map.map_id).distinct()
    maps_result = await db.execute(maps_stmt)
    maps_covered = [row[0] for row in maps_result.all()]

    return EvidenceOut(
        total_matches_analyzed=total_matches,
        total_rounds_analyzed=total_games,
        agents_covered=total_agents,
        maps_covered=maps_covered,
        data_source="GRID Esports (Sky's The Limit 2026 Hackathon Data)",
    )