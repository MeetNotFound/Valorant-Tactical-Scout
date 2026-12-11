from typing import List, Optional
from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func, or_

from app.db.session import get_db
from app.models.sql_models import Match, Game, Map, Round, Roster, Player
from app.schemas.api_schemas import (
    GameBriefOut,
    MatchDetailOut,
    MatchOut,
    PlayerBriefOut,
    TournamentBriefOut,
)

router = APIRouter()


@router.get("/tournaments", response_model=List[TournamentBriefOut])
async def list_tournaments(db: AsyncSession = Depends(get_db)):
    """Distinct tournaments with match counts - feeds the match browser's
    dropdown so a whole event (e.g. one Masters) can be scoped in one click."""
    stmt = (
        select(Match.tournament, func.count(Match.match_id).label("n"))
        .where(Match.tournament.isnot(None))
        .group_by(Match.tournament)
        .order_by(Match.tournament.asc())
    )
    rows = (await db.execute(stmt)).all()
    return [
        TournamentBriefOut(tournament=r.tournament, match_count=r.n) for r in rows
    ]


@router.get("/teams", response_model=List[str])
async def list_teams(db: AsyncSession = Depends(get_db)):
    """Every distinct team name in ingested matches - feeds the anti-strat
    dropdown (paging /matches for all 857 rows just to collect names would
    be wasteful, and the limit caps at 200 anyway)."""
    stmt = select(Match.team1_name).where(Match.team1_name.isnot(None)).union(
        select(Match.team2_name).where(Match.team2_name.isnot(None))
    )
    rows = (await db.execute(stmt)).scalars().all()
    return sorted(rows, key=str.lower)


@router.get("", response_model=List[MatchOut])
async def list_matches(
    db: AsyncSession = Depends(get_db),
    tournament: Optional[str] = Query(None),
    q: Optional[str] = Query(
        None, description="free-text search: tournament, stage or team name"
    ),
    map_id: Optional[str] = Query(None),
    limit: int = Query(50, le=200),
    offset: int = Query(0, ge=0),
):
    stmt = select(Match).outerjoin(Game, Match.match_id == Game.match_id).outerjoin(
        Map, Game.map_id == Map.map_id
    )

    if tournament:
        stmt = stmt.where(Match.tournament.ilike(f"%{tournament}%"))
    if q:
        like = f"%{q}%"
        stmt = stmt.where(
            or_(
                Match.tournament.ilike(like),
                Match.stage.ilike(like),
                Match.team1_name.ilike(like),
                Match.team2_name.ilike(like),
            )
        )
    if map_id:
        stmt = stmt.where(Map.map_id.ilike(map_id))

    # Newest first: a search for an event name lists the most recent edition
    # on top, and a tournament's own matches read backwards from the final.
    stmt = (
        stmt.distinct()
        .order_by(Match.scheduled_start.desc().nullslast(), Match.match_id.desc())
        .limit(limit)
        .offset(offset)
    )
    result = await db.execute(stmt)
    matches = result.scalars().all()
    return matches


@router.get("/{match_id}", response_model=MatchDetailOut)
async def get_match(match_id: int, db: AsyncSession = Depends(get_db)):
    """One match with its games (map + round counts) and roster - the match
    focus endpoint: picking a search suggestion fetches this once and the
    frontend re-scopes map, rounds, heat and replay from the response."""
    stmt = select(Match).where(Match.match_id == match_id)
    result = await db.execute(stmt)
    match = result.scalar_one_or_none()
    if not match:
        from fastapi import HTTPException
        raise HTTPException(status_code=404, detail="Match not found")

    game_rows = (
        await db.execute(
            select(Game, func.count(Round.round_id).label("round_count"))
            .outerjoin(Round, Round.game_id == Game.game_id)
            .where(Game.match_id == match_id)
            .group_by(Game.game_id)
            .order_by(Game.game_number.asc().nullslast(), Game.game_id.asc())
        )
    ).all()
    games = [
        GameBriefOut(
            game_id=g.game_id,
            map_id=g.map_id,
            game_number=g.game_number,
            round_count=int(rc or 0),
        )
        for g, rc in game_rows
    ]

    roster_rows = (
        await db.execute(
            select(Roster.player_id, Player.name, Roster.team_id)
            .join(Player, Player.player_id == Roster.player_id)
            .join(Game, Game.game_id == Roster.game_id)
            .where(Game.match_id == match_id)
            .distinct()
            .order_by(Player.name)
        )
    ).all()
    players = [
        PlayerBriefOut(
            player_id=r.player_id,
            name=r.name,
            team=r.team_id,
        )
        for r in roster_rows
    ]

    return MatchDetailOut(
        match_id=match.match_id,
        tournament=match.tournament,
        stage=match.stage,
        scheduled_start=match.scheduled_start,
        team1_name=match.team1_name,
        team2_name=match.team2_name,
        total_rounds=match.total_rounds,
        games=games,
        players=players,
    )
