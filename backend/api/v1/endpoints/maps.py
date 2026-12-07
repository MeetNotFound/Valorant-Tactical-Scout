from typing import List, Optional

from fastapi import APIRouter, Depends
from sqlalchemy import select, func
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db
from app.models.sql_models import Map
from app.schemas.api_schemas import MapBoundsOut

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
