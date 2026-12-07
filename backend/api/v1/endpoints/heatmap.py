from typing import List, Optional
from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func, text, and_

from app.db.session import get_db
from app.models.sql_models import (
    UtilityPlacement,
    Round,
    Game,
    Map,
    Agent,
    Player,
)
from app.schemas.api_schemas import HeatmapOut, HeatmapPointOut

router = APIRouter()


@router.get("", response_model=HeatmapOut)
async def get_heatmap(
    db: AsyncSession = Depends(get_db),
    map_id: str = Query(..., description="Map name, e.g. Ascent"),
    side: Optional[str] = Query(None, description="attack or defend"),
    agent_id: Optional[str] = Query(None, description="Agent ID"),
    ability_name: Optional[str] = Query(None, description="Ability name"),
    round_min: Optional[int] = Query(None),
    round_max: Optional[int] = Query(None),
    limit: int = Query(5000, le=50000),
):
    # Bin coordinates into 100-unit zones for heatmap visualization
    bin_size = 100
    x_bin = func.floor(UtilityPlacement.cast_x / bin_size) * bin_size
    y_bin = func.floor(UtilityPlacement.cast_y / bin_size) * bin_size
    z_bin = func.floor(UtilityPlacement.cast_z / bin_size) * bin_size

    # Base query joining placements -> rounds -> games -> maps -> agents -> players
    stmt = (
        select(
            x_bin.label("x"),
            y_bin.label("y"),
            z_bin.label("z"),
            Agent.name.label("agent"),
            UtilityPlacement.ability_name.label("ability"),
            func.count().label("round_count"),
            func.count().label("sample_size"),
        )
        .join(Round, UtilityPlacement.round_id == Round.round_id)
        .join(Game, Round.game_id == Game.game_id)
        .join(Map, Game.map_id == Map.map_id)
        .join(Agent, UtilityPlacement.agent_id == Agent.agent_id)
        .join(Player, UtilityPlacement.player_id == Player.player_id)
        .where(Map.map_id.ilike(map_id))
        .group_by(
            x_bin,
            y_bin,
            z_bin,
            Agent.name,
            UtilityPlacement.ability_name,
        )
    )

    if side:
        stmt = stmt.where(Round.side == side)
    if agent_id:
        stmt = stmt.where(UtilityPlacement.agent_id == agent_id)
    if ability_name:
        stmt = stmt.where(UtilityPlacement.ability_name == ability_name)
    if round_min is not None:
        stmt = stmt.where(Round.round_number >= round_min)
    if round_max is not None:
        stmt = stmt.where(Round.round_number <= round_max)

    stmt = stmt.limit(limit)

    result = await db.execute(stmt)
    rows = result.all()

    points = [
        HeatmapPointOut(
            x=float(r.x),
            y=float(r.y),
            z=float(r.z or 0),
            intensity=min(1.0, r.round_count / 20.0),
            agent=r.agent,
            ability=r.ability,
            round_count=r.round_count,
            sample_size=r.sample_size,
        )
        for r in rows
    ]

    # Count total rounds analyzed for evidence panel
    total_stmt = (
        select(func.count(func.distinct(Round.round_id)))
        .join(Game, Round.game_id == Game.game_id)
        .join(Map, Game.map_id == Map.map_id)
        .where(Map.map_id.ilike(map_id))
    )
    total_result = await db.execute(total_stmt)
    total_rounds = total_result.scalar() or 0

    return HeatmapOut(
        map_id=map_id,
        points=points,
        total_rounds_analyzed=total_rounds,
    )