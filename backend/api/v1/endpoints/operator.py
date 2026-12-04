from typing import List, Optional
from fastapi import APIRouter, Depends, Query, Path
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func, and_

from app.db.session import get_db
from app.models.sql_models import (
    OperatorTendency,
    Round,
    Game,
    Map,
    Player,
    Agent,
)
from app.schemas.api_schemas import OperatorProfileOut, OperatorPositionOut

router = APIRouter()


@router.get("/{player_id}", response_model=OperatorProfileOut)
async def get_operator_profile(
    player_id: str = Path(..., description="Player ID"),
    db: AsyncSession = Depends(get_db),
):
    # Get player info
    player_stmt = select(Player).where(Player.player_id == player_id)
    player_result = await db.execute(player_stmt)
    player = player_result.scalar_one_or_none()
    if not player:
        from fastapi import HTTPException
        raise HTTPException(status_code=404, detail="Player not found")

    # Get operator tendencies for this player
    stmt = (
        select(
            OperatorTendency.position_x.label("x"),
            OperatorTendency.position_y.label("y"),
            OperatorTendency.aggression_level,
            OperatorTendency.round_time_seconds,
            func.count().label("count"),
            Agent.name.label("agent"),
        )
        .join(Agent, OperatorTendency.agent_id == Agent.agent_id)
        .where(OperatorTendency.player_id == player_id)
        .where(OperatorTendency.bought_operator == True)  # noqa: E712
        .group_by(
            OperatorTendency.position_x,
            OperatorTendency.position_y,
            OperatorTendency.aggression_level,
            OperatorTendency.round_time_seconds,
            Agent.name,
        )
    )

    result = await db.execute(stmt)
    rows = result.all()

    positions = [
        OperatorPositionOut(
            x=float(r.x) if r.x else 0.0,
            y=float(r.y) if r.y else 0.0,
            aggression_level=r.aggression_level or 1,
            round_time_seconds=r.round_time_seconds or 0,
            count=r.count,
        )
        for r in rows
    ]

    total_rounds = sum(p.count for p in positions)
    buy_rate = total_rounds / max(total_rounds, 1)  # placeholder logic

    # Preferred angles - cluster by rough x/y zones
    angle_zones = {}
    for p in positions:
        zone_key = f"x_{int(p.x // 500)}_y_{int(p.y // 500)}"
        if zone_key not in angle_zones:
            angle_zones[zone_key] = {"count": 0, "x": p.x, "y": p.y}
        angle_zones[zone_key]["count"] += p.count

    preferred_angles = sorted(
        angle_zones.values(), key=lambda v: v["count"], reverse=True
    )[:5]

    return OperatorProfileOut(
        player_id=player_id,
        player_name=player.name,
        agent=rows[0].agent if rows else None,
        operator_buy_rate=round(buy_rate, 2),
        total_rounds=total_rounds,
        positions=positions,
        preferred_angles=preferred_angles,
    )