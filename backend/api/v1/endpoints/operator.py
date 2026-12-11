from typing import List, Optional
from fastapi import APIRouter, Depends, Query, Path, HTTPException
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
    Roster,
)
from app.schemas.api_schemas import (
    OperatorProfileOut,
    OperatorPositionOut,
    PlayerBriefOut,
)

router = APIRouter()

# 500-unit grid zone, as the spec'd position clustering
ZONE = 500.0


@router.get("/players", response_model=List[PlayerBriefOut])
async def list_players(
    db: AsyncSession = Depends(get_db),
):
    """Players that appear in ingested rosters - feeds the profiler picker."""
    stmt = (
        select(Player.player_id, Player.name, Player.latest_team_name)
        .join(Roster, Roster.player_id == Player.player_id)
        .distinct()
        .order_by(Player.name)
    )
    rows = (await db.execute(stmt)).all()
    return [
        PlayerBriefOut(
            player_id=r.player_id, name=r.name, team=r.latest_team_name
        )
        for r in rows
    ]


@router.get("/{player_id}", response_model=OperatorProfileOut)
async def get_operator_profile(
    player_id: str = Path(..., description="Player ID"),
    db: AsyncSession = Depends(get_db),
    match_id: Optional[int] = Query(
        None,
        description="Scope the profile to this one match (match focus); "
        "omit for the player's whole career in the dataset",
    ),
):
    # Get player info
    player_stmt = select(Player).where(Player.player_id == player_id)
    player_result = await db.execute(player_stmt)
    player = player_result.scalar_one_or_none()
    if not player:
        raise HTTPException(status_code=404, detail="Player not found")

    # Rounds the player actually played (denominator for the buy rate).
    rounds_stmt = (
        select(func.count(Round.round_number))
        .select_from(Round)
        .join(Roster, Roster.game_id == Round.game_id)
        .where(Roster.player_id == player_id)
    )
    # Distinct rounds in which an Operator was bought/equipped/picked up.
    op_rounds_stmt = (
        select(func.count(func.distinct(OperatorTendency.round_id)))
        .where(OperatorTendency.player_id == player_id)
        .where(OperatorTendency.bought_operator == True)  # noqa: E712
    )
    if match_id is not None:
        # Match focus: only rounds of this match's games feed the profile.
        rounds_stmt = (
            rounds_stmt.join(Game, Game.game_id == Round.game_id).where(
                Game.match_id == match_id
            )
        )
        op_rounds_stmt = (
            op_rounds_stmt.join(
                Round, OperatorTendency.round_id == Round.round_id
            )
            .join(Game, Round.game_id == Game.game_id)
            .where(Game.match_id == match_id)
        )
    rounds_played = (await db.execute(rounds_stmt)).scalar() or 0
    operator_rounds = (await db.execute(op_rounds_stmt)).scalar() or 0

    # Raw operator-hold rows (position + aim + aggression per event).
    stmt = (
        select(
            OperatorTendency.position_x.label("x"),
            OperatorTendency.position_y.label("y"),
            OperatorTendency.aim_x,
            OperatorTendency.aim_y,
            OperatorTendency.aggression_level,
            func.count().label("count"),
            Agent.name.label("agent"),
        )
        .join(Agent, OperatorTendency.agent_id == Agent.agent_id)
        .where(OperatorTendency.player_id == player_id)
        .where(OperatorTendency.bought_operator == True)  # noqa: E712
        .group_by(
            OperatorTendency.position_x,
            OperatorTendency.position_y,
            OperatorTendency.aim_x,
            OperatorTendency.aim_y,
            OperatorTendency.aggression_level,
            Agent.name,
        )
    )
    if match_id is not None:
        stmt = (
            stmt.join(Round, OperatorTendency.round_id == Round.round_id)
            .join(Game, Round.game_id == Game.game_id)
            .where(Game.match_id == match_id)
        )

    result = await db.execute(stmt)
    rows = result.all()

    # Cluster into 500-unit zones (spec: position clustering), averaging
    # aggression and aim direction across each zone's holds.
    zones: dict = {}
    aggression_total = 0
    aggression_count = 0
    for r in rows:
        x = float(r.x or 0.0)
        y = float(r.y or 0.0)
        key = (int(x // ZONE), int(y // ZONE))
        z = zones.setdefault(
            key,
            {
                "x": 0.0,
                "y": 0.0,
                "count": 0,
                "agg": 0,
                "aim_x": 0.0,
                "aim_y": 0.0,
                "aim_n": 0,
            },
        )
        c = int(r.count)
        z["count"] += c
        z["agg"] += (r.aggression_level or 1) * c
        # zone centre, weight-averaged positions
        z["x"] += (x + ZONE / 2) * c
        z["y"] += (y + ZONE / 2) * c
        if r.aim_x is not None and r.aim_y is not None:
            z["aim_x"] += float(r.aim_x) * c
            z["aim_y"] += float(r.aim_y) * c
            z["aim_n"] += c
        aggression_total += (r.aggression_level or 1) * c
        aggression_count += c

    positions: List[OperatorPositionOut] = []
    angle_zones = []
    for z in zones.values():
        c = max(1, z["count"])
        positions.append(
            OperatorPositionOut(
                x=z["x"] / c,
                y=z["y"] / c,
                aggression_level=round(z["agg"] / c),
                round_time_seconds=0,
                count=z["count"],
                aim_x=(z["aim_x"] / z["aim_n"]) if z["aim_n"] else None,
                aim_y=(z["aim_y"] / z["aim_n"]) if z["aim_n"] else None,
            )
        )
        angle_zones.append(
            {
                "count": z["count"],
                "x": z["x"] / c,
                "y": z["y"] / c,
                "aggression_level": round(z["agg"] / c),
            }
        )

    preferred_angles = sorted(
        angle_zones, key=lambda v: v["count"], reverse=True
    )[:5]

    buy_rate = operator_rounds / max(rounds_played, 1)
    agent_names = sorted({r.agent for r in rows if r.agent})

    return OperatorProfileOut(
        player_id=player_id,
        player_name=player.name,
        agent=", ".join(agent_names) if agent_names else None,
        operator_buy_rate=round(buy_rate, 2),
        total_rounds=rounds_played,
        operator_rounds=operator_rounds,
        aggression_avg=(
            round(aggression_total / aggression_count, 1)
            if aggression_count
            else None
        ),
        positions=positions,
        preferred_angles=preferred_angles,
    )
