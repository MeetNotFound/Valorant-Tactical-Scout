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


async def _series_scores(db: AsyncSession, match_ids: List[int]) -> dict:
    """maps-won per team for each match, derived from `games` winners.

    Returns {match_id: (team1_score, team2_score, winner_team_id)}.
    """
    if not match_ids:
        return {}
    game_rows = (
        await db.execute(
            select(Game.match_id, Game.winner_team_id, func.count())
            .where(Game.match_id.in_(match_ids), Game.winner_team_id.isnot(None))
            .group_by(Game.match_id, Game.winner_team_id)
        )
    ).all()
    matches = (
        await db.execute(
            select(Match.match_id, Match.team1_id, Match.team2_id).where(
                Match.match_id.in_(match_ids)
            )
        )
    ).all()
    out: dict = {}
    team_map = {mid: (str(t1), str(t2)) for mid, t1, t2 in matches}
    scores: dict = {mid: [0, 0] for mid, _t1, _t2 in matches}
    for mid, winner, n in game_rows:
        if mid not in scores or winner is None:
            continue
        t1, t2 = team_map[mid]
        if str(winner) == t1:
            scores[mid][0] += n
        elif str(winner) == t2:
            scores[mid][1] += n
    for mid, (s1, s2) in scores.items():
        t1, t2 = team_map[mid]
        winner_id = None
        if s1 > s2:
            winner_id = t1
        elif s2 > s1:
            winner_id = t2
        out[mid] = (s1, s2, winner_id)
    return out


async def _match_maps(db: AsyncSession, match_ids: List[int]) -> dict:
    """map names per match, in game order.

    One query for a whole page of matches - the list rows show the
    series' maps without a detail fetch per row.
    """
    if not match_ids:
        return {}
    rows = (
        await db.execute(
            select(Game.match_id, Map.name)
            .join(Map, Map.map_id == Game.map_id)
            .where(Game.match_id.in_(match_ids))
            .order_by(Game.game_number.asc().nullslast(), Game.game_id.asc())
        )
    ).all()
    out: dict = {}
    for mid, name in rows:
        out.setdefault(mid, []).append(name)
    return out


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
    limit: int = Query(50, le=1000),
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
    scores = await _series_scores(db, [m.match_id for m in matches])
    maps = await _match_maps(db, [m.match_id for m in matches])
    out = []
    for m in matches:
        item = MatchOut.model_validate(m)
        s1, s2, winner = scores.get(m.match_id, (0, 0, None))
        item.team1_score = s1
        item.team2_score = s2
        item.winner_team_id = winner
        item.maps = maps.get(m.match_id, [])
        out.append(item)
    return out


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

    scores = await _series_scores(db, [match_id])
    s1, s2, winner = scores.get(match_id, (0, 0, None))
    maps = await _match_maps(db, [match_id])

    return MatchDetailOut(
        match_id=match.match_id,
        tournament=match.tournament,
        stage=match.stage,
        scheduled_start=match.scheduled_start,
        team1_name=match.team1_name,
        team2_name=match.team2_name,
        team1_id=str(match.team1_id) if match.team1_id is not None else None,
        team2_id=str(match.team2_id) if match.team2_id is not None else None,
        total_rounds=match.total_rounds,
        team1_score=s1,
        team2_score=s2,
        winner_team_id=winner,
        maps=maps.get(match_id, []),
        games=games,
        players=players,
    )
