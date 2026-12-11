from typing import Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func

from app.db.session import get_db
from app.models.sql_models import Match, Game, Map, Agent, Round, Roster
from app.schemas.api_schemas import EvidenceOut

router = APIRouter()


@router.get("", response_model=EvidenceOut)
async def get_evidence(
    db: AsyncSession = Depends(get_db),
    match_id: Optional[int] = Query(
        None,
        description="Count only this match's games/rounds/agents/maps "
        "(match focus); omit for the whole dataset",
    ),
):
    if match_id is not None:
        # Match focus: the panel must describe the searched match, not the
        # dataset -1 match, its rounds, the agents its rosters fielded and
        # the maps it was played on.
        exists = (
            await db.execute(
                select(func.count(Match.match_id)).where(
                    Match.match_id == match_id
                )
            )
        ).scalar() or 0
        if not exists:
            return EvidenceOut(
                total_matches_analyzed=0,
                total_rounds_analyzed=0,
                agents_covered=0,
                maps_covered=[],
                data_source="GRID Esports (Sky's The Limit 2026 Hackathon Data)",
            )

        rounds = (
            await db.execute(
                select(func.count(Round.round_id))
                .select_from(Round)
                .join(Game, Round.game_id == Game.game_id)
                .where(Game.match_id == match_id)
            )
        ).scalar() or 0

        agents = (
            await db.execute(
                select(func.count(func.distinct(Roster.character_id)))
                .select_from(Roster)
                .join(Game, Game.game_id == Roster.game_id)
                .where(Game.match_id == match_id)
                .where(Roster.character_id.isnot(None))
            )
        ).scalar() or 0

        maps = (
            await db.execute(
                select(Map.map_id)
                .join(Game, Game.map_id == Map.map_id)
                .where(Game.match_id == match_id)
                .distinct()
            )
        ).scalars().all()

        return EvidenceOut(
            total_matches_analyzed=1,
            total_rounds_analyzed=rounds,
            agents_covered=agents,
            maps_covered=list(maps),
            data_source="GRID Esports (Sky's The Limit 2026 Hackathon Data)",
        )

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
