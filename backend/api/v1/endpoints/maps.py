from typing import List, Optional

from fastapi import APIRouter, Depends
from sqlalchemy import select, func, case
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db
from app.models.sql_models import Map, Game, RoundStat
from app.schemas.api_schemas import MapBoundsOut, MapStatOut

router = APIRouter()


def _parse_point(wkt: Optional[str]) -> Optional[List[float]]:
    """'POINT(-4838 -10619)' -> [-4838.0, -10619.0]"""
    if not wkt or "POINT" not in wkt:
        return None
    try:
        inner = wkt[wkt.index("(") + 1 : wkt.index(")")]
        x, y = inner.split()
        return [float(x), float(y)]
    except (ValueError, IndexError):
        return None


@router.get("", response_model=List[MapBoundsOut])
async def list_maps(db: AsyncSession = Depends(get_db)):
    """Per-map GRID telemetry bounds.

    The ETL records the min/max of every player position seen on each map;
    the frontend uses them to project GRID coordinates onto the map GLB.
    """
    stmt = select(
        Map.map_id,
        Map.name,
        func.ST_AsText(Map.bounds_min).label("bmin"),
        func.ST_AsText(Map.bounds_max).label("bmax"),
    )
    rows = (await db.execute(stmt)).all()
    return [
        MapBoundsOut(
            map_id=r.map_id,
            name=r.name,
            grid_min=_parse_point(r.bmin),
            grid_max=_parse_point(r.bmax),
        )
        for r in rows
    ]


@router.get("/stats", response_model=List[MapStatOut])
async def map_stats(db: AsyncSession = Depends(get_db)):
    """Series count and attack/defense round splits per map.

    Team-agnostic by design: "attack wins 56% of rounds on Lotus" is a
    property of the map itself, so the map pool reads the same for every
    scout. The headline rate is the attack side's round win rate (the
    map's lean); defense wins the complement of it.
    """
    games_rows = await db.execute(
        select(Game.map_id, func.count().label("games")).group_by(Game.map_id)
    )
    games = {r.map_id: int(r.games) for r in games_rows.all()}

    # round_stats carries both the attacking team and whether the attack
    # held - undecided rounds drop out of the denominators
    rounds_rows = await db.execute(
        select(
            Game.map_id,
            func.count().label("rounds"),
            func.coalesce(
                func.sum(case((RoundStat.attacker_won.is_(True), 1), else_=0)), 0
            ).label("atk_won"),
        )
        .join(RoundStat, RoundStat.game_id == Game.game_id)
        .where(RoundStat.attacker_won.isnot(None))
        .group_by(Game.map_id)
    )
    splits = {r.map_id: (int(r.rounds), int(r.atk_won)) for r in rounds_rows.all()}

    names_rows = await db.execute(select(Map.map_id, Map.name))
    names = {r.map_id: r.name for r in names_rows.all()}

    out = []
    for map_id, played in games.items():
        rounds, atk_won = splits.get(map_id, (0, 0))
        def_won = rounds - atk_won
        out.append(
            MapStatOut(
                map_id=map_id,
                name=names.get(map_id, map_id),
                games=played,
                rounds=rounds,
                atk_won=atk_won,
                def_won=def_won,
                atk_win_rate=round(atk_won / rounds, 3) if rounds else None,
                def_win_rate=round(def_won / rounds, 3) if rounds else None,
            )
        )
    # busiest maps first: the pool view leads with the maps actually played
    out.sort(key=lambda m: -m.games)
    return out
