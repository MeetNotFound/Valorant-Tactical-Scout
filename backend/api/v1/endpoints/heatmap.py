from typing import List, Optional
from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func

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


def _placement_query(
    map_id: str,
    side: Optional[str],
    agent_id: Optional[str],
    ability_name: Optional[str],
    round_min: Optional[int],
    round_max: Optional[int],
    match_ids: Optional[List[int]] = None,
):
    """Placements joined to their round/game/map/agent/player, with the
    requested filters applied. `ability_name` is optional so the caller can
    ask for the *unfiltered* ability list (for the UI dropdown) while the
    points themselves honour the filter. `match_ids` scopes the heat to an
    explicit set of matches (the match browser's selection)."""
    bin_size = 100
    stmt = (
        select(
            (func.floor(UtilityPlacement.cast_x / bin_size) * bin_size).label("cx"),
            (func.floor(UtilityPlacement.cast_y / bin_size) * bin_size).label("cy"),
            (func.floor(UtilityPlacement.cast_z / bin_size) * bin_size).label("cz"),
            UtilityPlacement.ability_name.label("ability"),
            Agent.name.label("agent"),
        )
        .join(Round, UtilityPlacement.round_id == Round.round_id)
        .join(Game, Round.game_id == Game.game_id)
        .join(Map, Game.map_id == Map.map_id)
        .join(Agent, UtilityPlacement.agent_id == Agent.agent_id)
        .join(Player, UtilityPlacement.player_id == Player.player_id)
        .where(Map.map_id.ilike(map_id))
    )
    if match_ids is not None:
        stmt = stmt.where(Game.match_id.in_(match_ids))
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
    return stmt


@router.get("", response_model=HeatmapOut)
async def get_heatmap(
    db: AsyncSession = Depends(get_db),
    map_id: str = Query(..., description="Map name, e.g. Ascent"),
    side: Optional[str] = Query(None, description="attack or defend"),
    agent_id: Optional[str] = Query(None, description="Agent ID"),
    ability_name: Optional[str] = Query(None, description="Ability name"),
    round_min: Optional[int] = Query(None),
    round_max: Optional[int] = Query(None),
    match_ids: Optional[str] = Query(
        None,
        description="comma-separated match IDs to scope the heat to "
        "(the match browser's selection); empty string = no matches",
    ),
    limit: int = Query(20000, le=50000),
):
    """Utility placement heatmap, binned into 100-unit (1 m) cells.

    Points are one per *cell*, carrying that cell's dominant ability/agent
    and the cell's total cast count as intensity. The previous shape (one row
    per cell x agent x ability) had ~97k groups on Haven against an unordered
    LIMIT 5000, so the client only ever saw an arbitrary ~5% slice of the
    data - which is why the layer looked like a lopsided blob instead of a
    map-wide heat field. Aggregating to cells keeps every occupied cell in
    the response (Haven tops out near 14k) and makes the ordering
    deterministic: hottest cells first, so `limit` trims cold outliers
    rather than chopping the map in half.
    """
    # Absent param = every match; present (even empty) = exactly these IDs.
    # The match browser only sends it once a scope is active, so an empty
    # selection deliberately renders no heat instead of silently all of it.
    ids: Optional[List[int]] = None
    if match_ids is not None:
        ids = [int(x) for x in match_ids.split(",") if x.strip().isdigit()]

    placements = _placement_query(
        map_id, side, agent_id, ability_name, round_min, round_max, ids
    ).subquery("placements")

    grouped = (
        select(
            placements.c.cx,
            placements.c.cy,
            placements.c.cz,
            placements.c.ability,
            placements.c.agent,
            func.count().label("c"),
        )
        .group_by(
            placements.c.cx,
            placements.c.cy,
            placements.c.cz,
            placements.c.ability,
            placements.c.agent,
        )
        .subquery("grouped")
    )

    # Dominant ability/agent per cell: rank the (cell, ability, agent) groups
    # inside each cell, then keep rank 1 and sum the rest into the cell total.
    ranked = (
        select(
            grouped.c.cx,
            grouped.c.cy,
            grouped.c.cz,
            grouped.c.ability,
            grouped.c.agent,
            grouped.c.c,
            func.row_number()
            .over(
                partition_by=[grouped.c.cx, grouped.c.cy, grouped.c.cz],
                order_by=[grouped.c.c.desc(), grouped.c.ability.asc()],
            )
            .label("rn"),
        )
        .subquery("ranked")
    )

    cell_total = func.sum(ranked.c.c).label("total")
    stmt = (
        select(
            ranked.c.cx.label("x"),
            ranked.c.cy.label("y"),
            ranked.c.cz.label("z"),
            cell_total,
            ranked.c.ability,
            ranked.c.agent,
        )
        .where(ranked.c.rn == 1)
        .group_by(
            ranked.c.cx,
            ranked.c.cy,
            ranked.c.cz,
            ranked.c.ability,
            ranked.c.agent,
        )
        .order_by(
            func.sum(ranked.c.c).desc(),
            ranked.c.cx.asc(),
            ranked.c.cy.asc(),
        )
        .limit(limit)
    )

    result = await db.execute(stmt)
    rows = result.all()

    # Normalise against the busiest cell in *this* response so the cool ->
    # warm ramp always spans its full range, whatever filter narrowed it.
    peak = max((r.total for r in rows), default=0) or 1

    points = [
        HeatmapPointOut(
            x=float(r.x),
            y=float(r.y),
            z=float(r.z or 0),
            intensity=min(1.0, r.total / peak),
            agent=r.agent,
            ability=r.ability,
            round_count=r.total,
            sample_size=r.total,
        )
        for r in rows
    ]

    # Every ability seen in the window, ignoring `ability_name`: the UI keeps
    # its dropdown populated while the user filters the points by one of them.
    ability_rows = _placement_query(
        map_id, side, agent_id, None, round_min, round_max, ids
    ).subquery("ability_rows")
    abilities_stmt = select(func.distinct(ability_rows.c.ability))
    abilities = sorted(
        a for a in (await db.execute(abilities_stmt)).scalars().all() if a
    )

    # Count total rounds analyzed for evidence panel
    total_stmt = (
        select(func.count(func.distinct(Round.round_id)))
        .join(Game, Round.game_id == Game.game_id)
        .join(Map, Game.map_id == Map.map_id)
        .where(Map.map_id.ilike(map_id))
    )
    if ids is not None:
        total_stmt = total_stmt.where(Game.match_id.in_(ids))
    total_result = await db.execute(total_stmt)
    total_rounds = total_result.scalar() or 0

    return HeatmapOut(
        map_id=map_id,
        points=points,
        abilities=abilities,
        total_rounds_analyzed=total_rounds,
    )
