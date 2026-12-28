from typing import List, Optional
from fastapi import APIRouter, Depends, Query, Path, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func, and_, case

from app.db.session import get_db
from app.models.sql_models import (
    OperatorTendency,
    Round,
    Game,
    Map,
    Match,
    Player,
    PlayerGameStat,
    Agent,
    Roster,
)
from app.schemas.api_schemas import (
    OperatorProfileOut,
    OperatorPositionOut,
    PlayerBriefOut,
    PlayerStatOut,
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


@router.get("/players/stats", response_model=List[PlayerStatOut])
async def list_player_stats(
    db: AsyncSession = Depends(get_db),
    limit: int = Query(60, ge=1, le=1000),
    sort: str = Query("games", description="games | kd | adr | win_rate"),
    team: Optional[str] = Query(
        None, description="only players who played for this team (name match)"
    ),
):
    """Aggregate stat lines for the sortable roster table.

    The bulk twin of `/{player_id}/career`: one grouped query over
    player_game_stats joined to game winners (W-L) and rounds (ADR),
    plus each player's most-played character for the role/agent columns.
    `team` resolves a display name ("Cloud9") to the team ids found on
    the match sheet, so a roster view can scope itself to one side.
    """
    team_ids = None
    if team:
        like = f"%{team}%"
        id_rows = await db.execute(
            select(Match.team1_id)
            .where(Match.team1_name.ilike(like))
            .union(select(Match.team2_id).where(Match.team2_name.ilike(like)))
        )
        team_ids = [r[0] for r in id_rows.all() if r[0]]
        if not team_ids:
            return []

    rounds_per_game = (
        select(Round.game_id, func.count().label("rounds"))
        .group_by(Round.game_id)
        .subquery()
    )

    # most-played character per player (row_number over grouped counts)
    ranked_chars = (
        select(
            Roster.player_id,
            Roster.character_id,
            func.row_number().over(
                partition_by=Roster.player_id, order_by=func.count().desc()
            ).label("rn"),
        )
        .where(Roster.character_id.isnot(None))
        .group_by(Roster.player_id, Roster.character_id)
        .subquery()
    )
    top_char = (
        select(
            ranked_chars.c.player_id,
            ranked_chars.c.character_id.label("agent_id"),
        )
        .where(ranked_chars.c.rn == 1)
        .subquery()
    )

    stmt = (
        select(
            PlayerGameStat.player_id,
            Player.name,
            Player.latest_team_name.label("team"),
            func.count().label("games"),
            func.coalesce(
                func.sum(
                    case((Game.winner_team_id == PlayerGameStat.team_id, 1), else_=0)
                ),
                0,
            ).label("wins"),
            func.sum(case((Game.winner_team_id.isnot(None), 1), else_=0)).label(
                "decided"
            ),
            func.coalesce(func.sum(PlayerGameStat.kills), 0).label("kills"),
            func.coalesce(func.sum(PlayerGameStat.deaths), 0).label("deaths"),
            func.coalesce(func.sum(PlayerGameStat.assists), 0).label("assists"),
            func.coalesce(func.sum(PlayerGameStat.headshots), 0).label("headshots"),
            func.coalesce(func.sum(PlayerGameStat.damage_dealt), 0).label("damage"),
            func.coalesce(func.sum(PlayerGameStat.multikills), 0).label("multikills"),
            func.coalesce(func.sum(rounds_per_game.c.rounds), 0).label("rounds"),
            top_char.c.agent_id,
            Agent.name.label("agent_name"),
            Agent.class_type.label("role"),
        )
        .select_from(PlayerGameStat)
        .join(Game, Game.game_id == PlayerGameStat.game_id)
        .outerjoin(rounds_per_game, rounds_per_game.c.game_id == PlayerGameStat.game_id)
        .outerjoin(Player, Player.player_id == PlayerGameStat.player_id)
        .outerjoin(top_char, top_char.c.player_id == PlayerGameStat.player_id)
        .outerjoin(Agent, Agent.agent_id == top_char.c.agent_id)
        .group_by(
            PlayerGameStat.player_id,
            Player.name,
            Player.latest_team_name,
            top_char.c.agent_id,
            Agent.name,
            Agent.class_type,
        )
    )
    if team_ids is not None:
        stmt = stmt.where(PlayerGameStat.team_id.in_(team_ids))

    rows = (await db.execute(stmt)).all()

    # Every side the player actually turned out for, most-played first. The
    # `team` column above is only the latest club; the roster table's Teams
    # column wants the whole history, so walk stat line -> game -> match and
    # keep whichever side of the sheet that stat line was recorded under.
    sides = (
        select(
            PlayerGameStat.player_id.label("pid"),
            Match.team1_name.label("team_name"),
        )
        .select_from(PlayerGameStat)
        .join(Game, Game.game_id == PlayerGameStat.game_id)
        .join(Match, Match.match_id == Game.match_id)
        .where(
            Match.team1_id == PlayerGameStat.team_id,
            Match.team1_name.isnot(None),
        )
        .union_all(
            select(
                PlayerGameStat.player_id.label("pid"),
                Match.team2_name.label("team_name"),
            )
            .select_from(PlayerGameStat)
            .join(Game, Game.game_id == PlayerGameStat.game_id)
            .join(Match, Match.match_id == Game.match_id)
            .where(
                Match.team2_id == PlayerGameStat.team_id,
                Match.team2_name.isnot(None),
            )
        )
    )
    side_counts = (
        select(
            sides.c.pid,
            sides.c.team_name,
            func.count().label("n"),
        )
        .group_by(sides.c.pid, sides.c.team_name)
        .subquery()
    )
    team_rows = (
        select(side_counts.c.pid, side_counts.c.team_name)
        .order_by(
            side_counts.c.pid,
            side_counts.c.n.desc(),
            side_counts.c.team_name,
        )
    )
    teams_by_player: dict = {}
    for tr in (await db.execute(team_rows)).all():
        teams_by_player.setdefault(tr.pid, []).append(tr.team_name)

    out: List[PlayerStatOut] = []
    for r in rows:
        games = int(r.games or 0)
        decided = int(r.decided or 0)
        wins = int(r.wins or 0)
        kills = int(r.kills or 0)
        deaths = int(r.deaths or 0)
        assists = int(r.assists or 0)
        rounds = int(r.rounds or 0)
        out.append(
            PlayerStatOut(
                player_id=r.player_id,
                name=r.name,
                team=r.team,
                teams=teams_by_player.get(r.player_id)
                or ([r.team] if r.team else []),
                games=games,
                rounds=rounds,
                wins=wins,
                losses=max(decided - wins, 0),
                win_rate=round(wins / decided, 3) if decided else None,
                kills=kills,
                deaths=deaths,
                assists=assists,
                kd=round(kills / deaths, 2) if deaths else None,
                kda=round((kills + assists) / deaths, 2) if deaths else None,
                adr=round(int(r.damage or 0) / rounds, 1) if rounds else None,
                hs_rate=round(int(r.headshots or 0) / kills, 3) if kills else None,
                multikills=int(r.multikills or 0),
                top_agent_id=r.agent_id,
                top_agent=r.agent_name,
                role=r.role,
            )
        )

    sort_keys = {
        "games": lambda p: p.games,
        "kd": lambda p: p.kd,
        "adr": lambda p: p.adr,
        "win_rate": lambda p: p.win_rate,
    }
    key = sort_keys.get(sort, sort_keys["games"])
    # descending, with unknown values last
    out.sort(key=lambda p: (key(p) is None, -(key(p) or 0)))
    return out[:limit]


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
