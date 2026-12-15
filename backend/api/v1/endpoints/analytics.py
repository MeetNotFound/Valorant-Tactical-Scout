"""Round & series analytics built on the `round_stats` / `player_game_stats`
backfill: momentum, first-ball, post-plant, economy, player careers, agent
comps, standings and head-to-head.

Scoping convention shared by every route: optional `match_id`, `map_id`,
`team` and `tournament` filters narrow the rounds considered; omit them all
and the whole dataset is analysed.
"""

from collections import defaultdict
from datetime import datetime
import re
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import distinct, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db
from app.models.sql_models import (
    Agent,
    Game,
    Match,
    Player,
    PlayerGameStat,
    Round,
    Roster,
    RoundStat,
)
from app.schemas.api_schemas import (
    AgentCompOut,
    CompareOut,
    EconomyOut,
    OpeningDuelsOut,
    PlayerCareerGameOut,
    PlayerCareerOut,
    PostPlantOut,
    MomentumOut,
    MomentumPointOut,
    SandboxOutcomeOut,
    StandingsOut,
    StandingsRowOut,
)

router = APIRouter()
players_router = APIRouter()

# team-level loadout thresholds (5 players): full buy ~ rifle + armor,
# force ~ spectre/hero rifles, eco below that.
FULL_BUY = 17000
FORCE_BUY = 7000

WIN_POINTS = 3  # standings: win = 3, loss = 0


def _tier(loadout: Optional[int]) -> str:
    if loadout is None:
        return "eco"
    if loadout >= FULL_BUY:
        return "full"
    if loadout >= FORCE_BUY:
        return "force"
    return "eco"


def _round_filters(
    match_id: Optional[int],
    map_id: Optional[str],
    team: Optional[str],
    tournament: Optional[str],
):
    """WHERE clauses scoped onto round_stats via games/matches."""
    filters = []
    if match_id is not None:
        filters.append(RoundStat.match_id == match_id)
    if map_id:
        filters.append(Game.map_id.ilike(map_id))
    if team:
        like = f"%{team}%"
        filters.append(or_(Match.team1_name.ilike(like), Match.team2_name.ilike(like)))
    if tournament:
        filters.append(Match.tournament.ilike(f"%{tournament}%"))
    return filters


def _scoped_rounds(
    match_id: Optional[int],
    map_id: Optional[str],
    team: Optional[str],
    tournament: Optional[str],
):
    stmt = select(RoundStat).join(Game, Game.game_id == RoundStat.game_id).join(
        Match, Match.match_id == RoundStat.match_id
    )
    filters = _round_filters(match_id, map_id, team, tournament)
    if filters:
        stmt = stmt.where(*filters)
    return stmt


async def _team_names(db: AsyncSession, ids) -> dict:
    """Resolve team ids to display names via the matches table."""
    ids = [str(i) for i in ids if i]
    if not ids:
        return {}
    stmt = select(distinct(Match.team1_id), Match.team1_name).where(
        Match.team1_id.in_(ids)
    )
    stmt2 = select(distinct(Match.team2_id), Match.team2_name).where(
        Match.team2_id.in_(ids)
    )
    names = {}
    for tid, nm in (await db.execute(stmt)).all():
        if tid and nm:
            names[str(tid)] = nm
    for tid, nm in (await db.execute(stmt2)).all():
        if tid and nm:
            names.setdefault(str(tid), nm)
    return names


# ---------------------------------------------------------------------------
# Momentum / round-win probability
# ---------------------------------------------------------------------------


@router.get("/momentum", response_model=MomentumOut)
async def momentum(
    db: AsyncSession = Depends(get_db),
    match_id: Optional[int] = Query(None),
    map_id: Optional[str] = Query(None),
    team: Optional[str] = Query(None),
    tournament: Optional[str] = Query(None),
    window: int = Query(5, ge=2, le=15),
    limit: int = Query(400, ge=20, le=2000),
):
    """Round-by-round win momentum. With a single match in scope the chart is
    team1 vs team2; with a broader scope it falls back to attack vs defend
    (side momentum), which stays meaningful across mixed pairings."""
    stmt = (
        select(RoundStat, Game.game_number, Game.map_id, Game.match_id)
        .join(Game, Game.game_id == RoundStat.game_id)
        .join(Match, Match.match_id == RoundStat.match_id)
    )
    filters = _round_filters(match_id, map_id, team, tournament)
    if filters:
        stmt = stmt.where(*filters)
    # newest-first, capped, then reversed so the chart reads chronologically
    stmt = stmt.order_by(
        Match.scheduled_start.desc().nullslast(),
        Game.game_number.asc().nullslast(),
        RoundStat.round_number.asc(),
    ).limit(limit)
    rows = (await db.execute(stmt)).all()
    rows = list(reversed(rows))

    t1_id = t2_id = t1_name = t2_name = None
    side_mode = match_id is None
    if match_id is not None:
        match = (
            await db.execute(select(Match).where(Match.match_id == match_id))
        ).scalar_one_or_none()
        if match:
            t1_id, t2_id = str(match.team1_id), str(match.team2_id)
            t1_name, t2_name = match.team1_name, match.team2_name
    if side_mode:
        t1_name, t2_name = "Attack", "Defend"

    points: List[MomentumPointOut] = []
    w1 = w2 = 0
    trail: List[int] = []  # 1 if team1 won that round else 0
    for i, (rs, _gn, _mid, _mt) in enumerate(rows):
        if side_mode:
            if rs.attacker_won is None or rs.winner_team_id is None:
                key1 = None
            else:
                key1 = bool(rs.attacker_won)
        else:
            if rs.winner_team_id is None:
                key1 = None
            elif str(rs.winner_team_id) == t1_id:
                key1 = True
            else:
                key1 = False
        if key1 is True:
            w1 += 1
        elif key1 is False:
            w2 += 1
        if key1 is not None:
            trail.append(1 if key1 else 0)
            if len(trail) > window:
                trail.pop(0)
        mom = sum(trail) / len(trail) if len(trail) >= min(3, window) else None
        points.append(
            MomentumPointOut(
                round_index=i,
                game_id=rs.game_id,
                round_number=rs.round_number,
                winner_team_id=rs.winner_team_id,
                win_type=rs.win_type,
                team1_wins=w1,
                team2_wins=w2,
                momentum=round(mom, 3) if mom is not None else None,
            )
        )

    return MomentumOut(
        team1_id=t1_id,
        team1_name=t1_name,
        team2_id=t2_id,
        team2_name=t2_name,
        window=window,
        points=points,
    )


# ---------------------------------------------------------------------------
# First ball / opening duels
# ---------------------------------------------------------------------------


@router.get("/opening", response_model=OpeningDuelsOut)
async def opening_duels(
    db: AsyncSession = Depends(get_db),
    match_id: Optional[int] = Query(None),
    map_id: Optional[str] = Query(None),
    team: Optional[str] = Query(None),
    tournament: Optional[str] = Query(None),
):
    """First-blood stats: who opens, with what, and whether it converts."""
    stmt = _scoped_rounds(match_id, map_id, team, tournament)
    rows = (await db.execute(stmt)).scalars().all()
    rows = [r for r in rows if r.first_blood_killer_team_id]

    t1_id = None
    if match_id is not None:
        match = (
            await db.execute(select(Match).where(Match.match_id == match_id))
        ).scalar_one_or_none()
        if match:
            t1_id = str(match.team1_id)

    out = OpeningDuelsOut(rounds_with_first_blood=len(rows))
    weapons = defaultdict(lambda: [0, 0])  # weapon -> [count, converted]
    openers = defaultdict(lambda: [0, 0])  # player -> [fb, converted]
    attack_fb = attack_won = defend_fb = defend_won = 0

    for r in rows:
        killer_team = str(r.first_blood_killer_team_id)
        converted = r.winner_team_id is not None and str(r.winner_team_id) == killer_team
        if t1_id is not None:
            if killer_team == t1_id:
                out.first_bloods_team1 += 1
            else:
                out.first_bloods_team2 += 1
        if converted:
            if t1_id is not None and killer_team == t1_id:
                out.converted_team1 += 1
            elif t1_id is not None:
                out.converted_team2 += 1
        w = r.first_blood_weapon or "unknown"
        weapons[w][0] += 1
        if converted:
            weapons[w][1] += 1
        if r.first_blood_killer_id:
            openers[r.first_blood_killer_id][0] += 1
            if converted:
                openers[r.first_blood_killer_id][1] += 1
        # side split: did the side that drew first blood hold the round?
        if r.attacker_team_id is not None and r.attacker_won is not None:
            got_fb_as_attacker = killer_team == str(r.attacker_team_id)
            if got_fb_as_attacker:
                attack_fb += 1
                attack_won += 1 if r.attacker_won else 0
            else:
                defend_fb += 1
                defend_won += 1 if not r.attacker_won else 0

    total_conv = out.converted_team1 + out.converted_team2
    if t1_id is not None:
        fb_total = out.first_bloods_team1 + out.first_bloods_team2
        out.team1_first_blood_rate = (
            round(out.first_bloods_team1 / fb_total, 3) if fb_total else None
        )
    out.conversion_rate = (
        round(sum(1 for r in rows
                  if r.winner_team_id is not None
                  and str(r.winner_team_id) == str(r.first_blood_killer_team_id))
              / len(rows), 3)
        if rows else None
    )
    out.attack_fb_rounds, out.attack_fb_won = attack_fb, attack_won
    out.defend_fb_rounds, out.defend_fb_won = defend_fb, defend_won

    out.by_weapon = [
        {"weapon": w, "count": c, "win_rate": round(conv / c, 3) if c else None}
        for w, (c, conv) in sorted(weapons.items(), key=lambda kv: -kv[1][0])
    ][:8]

    top = sorted(openers.items(), key=lambda kv: -kv[1][0])[:10]
    names = {}
    if top:
        pids = [pid for pid, _ in top]
        for pid, nm in (
            await db.execute(select(Player.player_id, Player.name).where(
                Player.player_id.in_(pids)
            ))
        ).all():
            names[str(pid)] = nm
    out.top_openers = [
        {
            "player_id": pid,
            "name": names.get(pid),
            "first_bloods": c,
            "conversion": round(conv / c, 3) if c else None,
        }
        for pid, (c, conv) in top
    ]
    return out


# ---------------------------------------------------------------------------
# Post-plant conversion
# ---------------------------------------------------------------------------


@router.get("/postplant", response_model=PostPlantOut)
async def post_plant(
    db: AsyncSession = Depends(get_db),
    match_id: Optional[int] = Query(None),
    map_id: Optional[str] = Query(None),
    team: Optional[str] = Query(None),
    tournament: Optional[str] = Query(None),
):
    """Spike conversion: plant rate, hold rate, defuses, win-type mix."""
    stmt = _scoped_rounds(match_id, map_id, team, tournament)
    rows = (await db.execute(stmt)).scalars().all()

    out = PostPlantOut(total_rounds=len(rows))
    win_types = defaultdict(int)
    by_team = defaultdict(lambda: [0, 0])  # team -> [planted, held]
    for r in rows:
        if r.win_type:
            win_types[r.win_type] += 1
        if r.planter_team_id:
            out.rounds_planted += 1
            tid = str(r.planter_team_id)
            by_team[tid][0] += 1
            if r.winner_team_id is not None and str(r.winner_team_id) == tid:
                out.post_plant_won += 1
                by_team[tid][1] += 1
        if r.defuser_player_id:
            out.defuses += 1

    out.plant_rate = (
        round(out.rounds_planted / out.total_rounds, 3) if out.total_rounds else None
    )
    out.post_plant_win_rate = (
        round(out.post_plant_won / out.rounds_planted, 3) if out.rounds_planted else None
    )
    out.defuse_rate = (
        round(out.defuses / out.rounds_planted, 3) if out.rounds_planted else None
    )
    out.by_win_type = [
        {"win_type": k, "count": v}
        for k, v in sorted(win_types.items(), key=lambda kv: -kv[1])
    ]
    names = await _team_names(db, list(by_team.keys()))
    out.by_team = [
        {
            "team_id": tid,
            "name": names.get(tid),
            "planted": c,
            "held": held,
            "hold_rate": round(held / c, 3) if c else None,
        }
        for tid, (c, held) in sorted(by_team.items(), key=lambda kv: -kv[1][0])
    ][:12]
    return out


# ---------------------------------------------------------------------------
# Economy / buy-phase analyzer
# ---------------------------------------------------------------------------


@router.get("/economy", response_model=EconomyOut)
async def economy(
    db: AsyncSession = Depends(get_db),
    match_id: Optional[int] = Query(None),
    map_id: Optional[str] = Query(None),
    team: Optional[str] = Query(None),
    tournament: Optional[str] = Query(None),
):
    """How buy tier and loadout gaps decide rounds."""
    stmt = _scoped_rounds(match_id, map_id, team, tournament)
    rows = (await db.execute(stmt)).scalars().all()

    out = EconomyOut(total_rounds=len(rows))
    tier_stats = defaultdict(lambda: [0, 0, 0, 0])  # tier -> [rounds, wins, loadout, n]
    buckets = defaultdict(lambda: [0, 0])  # gap bucket -> [rounds, wins]
    bucket_labels = [
        (-10**9, -6000, "-6000+"),
        (-6000, -2500, "-6k..-2.5k"),
        (-2500, -500, "-2.5k..-0.5k"),
        (-500, 500, "even"),
        (500, 2500, "+0.5k..+2.5k"),
        (2500, 6000, "+2.5k..+6k"),
        (6000, 10**9, "+6k+"),
    ]
    attack_w = attack_n = defend_w = defend_n = 0

    for r in rows:
        # attacker perspective, then defender perspective
        sides = []
        if r.attacker_loadout is not None or r.defender_loadout is not None:
            sides.append((r.attacker_loadout, r.defender_loadout, r.attacker_won, "attack"))
            sides.append((r.defender_loadout, r.attacker_loadout,
                          (not r.attacker_won) if r.attacker_won is not None else None,
                          "defend"))
        for mine, theirs, won, side in sides:
            t = _tier(mine)
            st = tier_stats[t]
            st[0] += 1
            st[1] += 1 if won else 0
            if mine is not None:
                st[2] += mine
                st[3] += 1
            if won is not None:
                if side == "attack":
                    attack_n += 1
                    attack_w += 1 if won else 0
                else:
                    defend_n += 1
                    defend_w += 1 if won else 0
            if mine is not None and theirs is not None and won is not None:
                gap = mine - theirs
                for lo, hi, label in bucket_labels:
                    if lo <= gap < hi:
                        buckets[label][0] += 1
                        buckets[label][1] += 1 if won else 0
                        break
            # eco over full upset
            if t == "eco" and _tier(theirs) == "full" and won:
                out.eco_upsets += 1
            if t == "full":
                out.full_buy_rounds += 1

    order = ["full", "force", "eco"]
    out.tiers = [
        {
            "tier": t,
            "rounds": tier_stats[t][0],
            "wins": tier_stats[t][1],
            "win_rate": round(tier_stats[t][1] / tier_stats[t][0], 3)
            if tier_stats[t][0]
            else None,
            "avg_loadout": round(tier_stats[t][2] / tier_stats[t][3], 0)
            if tier_stats[t][3]
            else None,
            "avg_money": None,
        }
        for t in order
        if tier_stats[t][0]
    ]
    out.advantage_buckets = [
        {"bucket": label, "rounds": buckets[label][0],
         "win_rate": round(buckets[label][1] / buckets[label][0], 3)
         if buckets[label][0] else None}
        for _lo, _hi, label in bucket_labels
        if buckets[label][0]
    ]
    out.attack_win_rate = round(attack_w / attack_n, 3) if attack_n else None
    out.defend_win_rate = round(defend_w / defend_n, 3) if defend_n else None
    return out


# ---------------------------------------------------------------------------
# "What would I do" sandbox
# ---------------------------------------------------------------------------


@router.get("/sandbox", response_model=SandboxOutcomeOut)
async def sandbox(
    db: AsyncSession = Depends(get_db),
    side: str = Query("attack", pattern="^(attack|defend)$"),
    my_tier: str = Query("full", pattern="^(full|force|eco)$"),
    opp_tier: str = Query("full", pattern="^(full|force|eco)$"),
    map_id: Optional[str] = Query(None),
    match_id: Optional[int] = Query(
        None, description="Only rounds of this match (match focus)."
    ),
    round_number: Optional[int] = Query(None, ge=1),
    agent_id: Optional[str] = Query(None),
):
    """Historical round-win probability for a buy scenario. Answers 'what
    would I do' by showing how each of your possible buys performed against
    this opponent tier in the same conditions."""
    stmt = select(
        RoundStat.attacker_loadout,
        RoundStat.defender_loadout,
        RoundStat.attacker_won,
        RoundStat.match_id,
    ).join(Game, Game.game_id == RoundStat.game_id)
    if map_id:
        stmt = stmt.where(Game.map_id.ilike(map_id))
    if match_id is not None:
        stmt = stmt.where(RoundStat.match_id == match_id)
    if round_number is not None:
        stmt = stmt.where(RoundStat.round_number == round_number)
    if agent_id:
        # rounds of games where that agent played on the chosen side
        side_pat = f"{side[:6]}%"
        stmt = stmt.where(
            select(Roster.roster_id)
            .where(
                Roster.game_id == RoundStat.game_id,
                Roster.character_id == agent_id,
                func.lower(Roster.side).like(side_pat),
            )
            .exists()
        )
    rows = (await db.execute(stmt)).all()

    stats = defaultdict(lambda: [0, 0])  # my_tier -> [rounds, wins]
    side_stats = [0, 0]
    for atk_lo, def_lo, atk_won, _mid in rows:
        if atk_won is None:
            continue
        if side == "attack":
            mine, theirs, won = atk_lo, def_lo, bool(atk_won)
        else:
            mine, theirs, won = def_lo, atk_lo, not bool(atk_won)
        if mine is None and theirs is None:
            continue
        t = _tier(mine)
        stats[t][0] += 1
        stats[t][1] += 1 if won else 0
        side_stats[0] += 1
        side_stats[1] += 1 if won else 0

    cur = stats.get(my_tier, [0, 0])
    opp = stats.get(opp_tier, [0, 0])  # same-tier reference not used directly
    win_rate = round(cur[1] / cur[0], 3) if cur[0] else None

    # alternatives: your other buy tiers vs this scenario's opponent tier.
    # Opponent tier only shifts things if we split rows by it - recompute.
    opp_stats = defaultdict(lambda: [0, 0])
    for atk_lo, def_lo, atk_won, _mid in rows:
        if atk_won is None:
            continue
        if side == "attack":
            mine, theirs, won = atk_lo, def_lo, bool(atk_won)
        else:
            mine, theirs, won = def_lo, atk_lo, not bool(atk_won)
        if _tier(theirs) != opp_tier:
            continue
        t = _tier(mine)
        opp_stats[t][0] += 1
        opp_stats[t][1] += 1 if won else 0

    chosen = opp_stats.get(my_tier, [0, 0])
    chosen_rate = round(chosen[1] / chosen[0], 3) if chosen[0] else None
    alternatives = [
        {
            "tier": t,
            "win_rate": round(opp_stats[t][1] / opp_stats[t][0], 3)
            if opp_stats[t][0]
            else None,
            "rounds": opp_stats[t][0],
        }
        for t in ("full", "force", "eco")
        if opp_stats[t][0]
    ]
    note = None
    if chosen[0] < 20:
        note = "Thin sample for this exact matchup - treat as indicative."
    elif chosen_rate is not None and alternatives:
        best = max(alternatives, key=lambda a: a["win_rate"] or 0)
        if best["tier"] != my_tier and (best["win_rate"] or 0) - chosen_rate > 0.08:
            note = (
                f"History favours a {best['tier']} buy here "
                f"({best['win_rate']:.0%} vs {chosen_rate:.0%})."
            )

    return SandboxOutcomeOut(
        win_rate=chosen_rate,
        rounds=chosen[0],
        alternatives=alternatives,
        side_win_rate=round(side_stats[1] / side_stats[0], 3) if side_stats[0] else None,
        note=note,
    )


# ---------------------------------------------------------------------------
# Player career pages
# ---------------------------------------------------------------------------


@players_router.get("/{player_id}/career", response_model=PlayerCareerOut)
async def player_career(player_id: str, db: AsyncSession = Depends(get_db)):
    """Career page: totals, per-map / per-agent splits and recent games."""
    player = (
        await db.execute(select(Player).where(Player.player_id == player_id))
    ).scalar_one_or_none()
    if not player:
        raise HTTPException(status_code=404, detail="Player not found")

    stmt = (
        select(
            PlayerGameStat,
            Game.map_id,
            Game.winner_team_id,
            Match.team1_id,
            Match.team2_id,
            Match.team1_name,
            Match.team2_name,
            Match.tournament,
            Match.scheduled_start,
            Roster.character_id,
        )
        .join(Game, Game.game_id == PlayerGameStat.game_id)
        .join(Match, Match.match_id == Game.match_id)
        .outerjoin(
            Roster,
            (Roster.game_id == PlayerGameStat.game_id)
            & (Roster.player_id == PlayerGameStat.player_id),
        )
        .where(PlayerGameStat.player_id == player_id)
        .order_by(Match.scheduled_start.desc().nullslast(), Game.game_number.asc())
    )
    rows = (await db.execute(stmt)).all()

    out = PlayerCareerOut(
        player_id=player_id,
        name=player.name,
        team=player.latest_team_name,
    )
    by_map = defaultdict(lambda: [0, 0, 0, 0])  # map -> [games, wins, k, d]
    by_agent = defaultdict(lambda: [0, 0, 0, 0])
    recent: List[PlayerCareerGameOut] = []

    for (pgs, map_id, winner, t1, t2, t1n, t2n, tourney, start, char) in rows:
        out.games += 1
        out.kills += pgs.kills or 0
        out.deaths += pgs.deaths or 0
        out.assists += pgs.assists or 0
        out.headshots += pgs.headshots or 0
        out.multikills += pgs.multikills or 0
        won = None
        if winner is not None:
            won = str(winner) == str(pgs.team_id)
            if won:
                out.wins += 1
            else:
                out.losses += 1
        m = map_id or "unknown"
        by_map[m][0] += 1
        by_map[m][1] += 1 if won else 0
        by_map[m][2] += pgs.kills or 0
        by_map[m][3] += pgs.deaths or 0
        if char:
            by_agent[char][0] += 1
            by_agent[char][1] += 1 if won else 0
            by_agent[char][2] += pgs.kills or 0
            by_agent[char][3] += pgs.deaths or 0
        if len(recent) < 12:
            opp = None
            if t1 is not None and str(pgs.team_id) == str(t1):
                opp = t2n
            elif t2 is not None:
                opp = t1n
            recent.append(
                PlayerCareerGameOut(
                    match_id=pgs.match_id,
                    game_id=pgs.game_id,
                    map_id=map_id,
                    tournament=tourney,
                    scheduled_start=start,
                    team_id=pgs.team_id,
                    opponent=opp,
                    agent_id=char,
                    won=won,
                    kills=pgs.kills or 0,
                    deaths=pgs.deaths or 0,
                    assists=pgs.assists or 0,
                    headshots=pgs.headshots or 0,
                    damage_dealt=pgs.damage_dealt or 0,
                    multikills=pgs.multikills or 0,
                )
            )

    out.kda = (
        round((out.kills + out.assists) / out.deaths, 2) if out.deaths else float(out.kills)
    )
    out.kd = round(out.kills / out.deaths, 2) if out.deaths else float(out.kills)
    out.win_rate = round(out.wins / out.games, 3) if out.games else None
    out.hs_rate = (
        round(out.headshots / out.kills, 3) if out.kills else None
    )
    out.avg_damage = (
        round(
            sum(g.damage_dealt for g in recent) / max(len(recent), 1), 0
        )
        if recent
        else None
    )

    agent_names = {}
    for aid in list(by_agent.keys()):
        nm = (
            await db.execute(select(Agent.name).where(Agent.agent_id == aid))
        ).scalar_one_or_none()
        if nm:
            agent_names[aid] = nm

    out.by_map = [
        {"map_id": k, "games": v[0], "wins": v[1],
         "win_rate": round(v[1] / v[0], 3) if v[0] else None,
         "kd": round(v[2] / v[3], 2) if v[3] else v[2]}
        for k, v in sorted(by_map.items(), key=lambda kv: -kv[1][0])
    ]
    out.by_agent = [
        {"agent_id": k, "name": agent_names.get(k), "games": v[0], "wins": v[1],
         "win_rate": round(v[1] / v[0], 3) if v[0] else None,
         "kd": round(v[2] / v[3], 2) if v[3] else v[2]}
        for k, v in sorted(by_agent.items(), key=lambda kv: -kv[1][0])
    ]
    out.recent_games = recent

    # opening-duel record
    fb = (
        await db.execute(
            select(
                func.count()
                .filter(RoundStat.first_blood_killer_id == player_id),
                func.count()
                .filter(RoundStat.first_blood_victim_id == player_id),
            ).select_from(RoundStat)
        )
    ).one()
    out.first_bloods, out.first_blood_deaths = int(fb[0] or 0), int(fb[1] or 0)

    # rounds played = rounds in every game this player appeared in
    out.rounds = int(
        await db.scalar(
            select(func.count())
            .select_from(Round)
            .where(
                Round.game_id.in_(
                    select(PlayerGameStat.game_id).where(
                        PlayerGameStat.player_id == player_id
                    )
                )
            )
        )
        or 0
    )
    return out


# ---------------------------------------------------------------------------
# Agent composition analyzer
# ---------------------------------------------------------------------------


@router.get("/comps", response_model=AgentCompOut)
async def agent_comps(
    db: AsyncSession = Depends(get_db),
    map_id: Optional[str] = Query(None),
    match_id: Optional[int] = Query(
        None, description="Only games of this match (match focus)."
    ),
    min_games: int = Query(1, ge=1),
    limit: int = Query(20, ge=1, le=100),
):
    """Team compositions (5-agent sets) with win rates, per-agent presence and
    pair synergy. Sourced from rosters + game winners - no backfill needed."""
    stmt = (
        select(
            Roster.game_id,
            Roster.team_id,
            Roster.character_id,
            Game.winner_team_id,
            Game.map_id,
        )
        .join(Game, Game.game_id == Roster.game_id)
        .where(Roster.character_id.isnot(None))
    )
    if map_id:
        stmt = stmt.where(Game.map_id.ilike(map_id))
    if match_id is not None:
        stmt = stmt.where(Game.match_id == match_id)
    rows = (await db.execute(stmt)).all()

    comps = defaultdict(lambda: [0, 0, set()])  # agent tuple -> [games, wins, maps]
    agents = defaultdict(lambda: [0, 0])  # agent -> [games, wins]
    pairs = defaultdict(lambda: [0, 0])  # (a,b) -> [games, wins]
    overall = [0, 0]

    game_teams = defaultdict(list)  # (game, team) -> [agents]
    meta = {}
    for game_id, team_id, char, winner, mid_map in rows:
        key = (game_id, str(team_id))
        game_teams[key].append(char)
        meta[game_id] = (str(winner) if winner else None, mid_map)

    for (game_id, team_id), agent_list in game_teams.items():
        agent_list = sorted(set(agent_list))
        winner, mid_map = meta.get(game_id, (None, None))
        won = winner is not None and winner == team_id
        overall[0] += 1
        overall[1] += 1 if won else 0
        if len(agent_list) >= 3:  # only near-complete rosters form a comp
            c = comps[tuple(agent_list)]
            c[0] += 1
            c[1] += 1 if won else 0
            if mid_map:
                c[2].add(mid_map)
        for a in agent_list:
            agents[a][0] += 1
            agents[a][1] += 1 if won else 0
        for i in range(len(agent_list)):
            for j in range(i + 1, len(agent_list)):
                p = pairs[(agent_list[i], agent_list[j])]
                p[0] += 1
                p[1] += 1 if won else 0

    baseline = overall[1] / overall[0] if overall[0] else 0.5

    out = AgentCompOut(map_id=map_id, min_games=min_games)
    out.team_games = overall[0]
    out.comps = [
        {
            "agents": list(key),
            "games": v[0],
            "wins": v[1],
            "win_rate": round(v[1] / v[0], 3),
            "maps": sorted(v[2]),
        }
        for key, v in comps.items()
        if v[0] >= min_games
    ]
    out.comps.sort(key=lambda c: (-(c["win_rate"] or 0), -c["games"]))
    out.comps = out.comps[:limit]

    agent_names = {}
    for (aid, nm) in (
        await db.execute(select(Agent.agent_id, Agent.name))
    ).all():
        agent_names[aid] = nm
    out.agents = [
        {"agent_id": a, "name": agent_names.get(a), "games": v[0], "wins": v[1],
         "win_rate": round(v[1] / v[0], 3) if v[0] else None}
        for a, v in sorted(agents.items(), key=lambda kv: -kv[1][0])
    ]

    ranked = []
    for (a, b), (g, w) in pairs.items():
        if g < max(min_games, 3):
            continue
        wr = w / g
        ranked.append(
            {"a": a, "b": b, "games": g, "win_rate": round(wr, 3),
             "lift": round(wr - baseline, 3)}
        )
    ranked.sort(key=lambda p: -p["lift"])
    out.pairings = ranked[: limit // 2] + ranked[-(limit // 2):] if len(ranked) > limit else ranked
    return out


# ---------------------------------------------------------------------------
# Tournament standings
# ---------------------------------------------------------------------------


@router.get("/standings", response_model=StandingsOut)
async def standings(
    db: AsyncSession = Depends(get_db),
    tournament: Optional[str] = Query(None),
    stage: Optional[str] = Query(None),
):
    """League table from series results + round differentials."""
    stmt = select(Match)
    if tournament:
        stmt = stmt.where(Match.tournament.ilike(f"%{tournament}%"))
    if stage:
        stmt = stmt.where(Match.stage.ilike(f"%{stage}%"))
    matches = (await db.execute(stmt)).scalars().all()
    if not matches:
        return StandingsOut(tournament=tournament, stage=stage, rows=[])
    mids = [m.match_id for m in matches]

    # series score per match: games won by team1 vs team2
    game_rows = (
        await db.execute(
            select(Game.match_id, Game.winner_team_id, func.count())
            .where(Game.match_id.in_(mids))
            .group_by(Game.match_id, Game.winner_team_id)
        )
    ).all()
    scores = defaultdict(lambda: [0, 0])  # match -> [t1_maps, t2_maps]
    match_by_id = {m.match_id: m for m in matches}
    for mid, winner, n in game_rows:
        m = match_by_id.get(mid)
        if not m or winner is None:
            continue
        if str(winner) == str(m.team1_id):
            scores[mid][0] += n
        elif str(winner) == str(m.team2_id):
            scores[mid][1] += n

    # round differentials per match+team
    round_rows = (
        await db.execute(
            select(
                Game.match_id, Round.winner_team_id, func.count()
            )
            .join(Round, Round.game_id == Game.game_id)
            .where(Game.match_id.in_(mids), Round.winner_team_id.isnot(None))
            .group_by(Game.match_id, Round.winner_team_id)
        )
    ).all()
    rounds = defaultdict(int)  # (match, team) -> rounds won
    for mid, winner, n in round_rows:
        rounds[(mid, str(winner))] += n

    table = defaultdict(
        lambda: {
            "played": 0, "wins": 0, "losses": 0,
            "mw": 0, "ml": 0, "rw": 0, "rl": 0,
        }
    )
    names = {}
    for m in matches:
        t1, t2 = str(m.team1_id), str(m.team2_id)
        names.setdefault(t1, m.team1_name)
        names.setdefault(t2, m.team2_name)
        s1, s2 = scores.get(m.match_id, [0, 0])
        if s1 == s2:
            continue  # unplayed / incomplete series
        winner_id, loser_id = (t1, t2) if s1 > s2 else (t2, t1)
        winner_maps, loser_maps = (s1, s2) if s1 > s2 else (s2, s1)
        for tid in (t1, t2):
            table[tid]["played"] += 1
        table[winner_id]["wins"] += 1
        table[winner_id]["mw"] += winner_maps
        table[winner_id]["ml"] += loser_maps
        table[loser_id]["losses"] += 1
        table[loser_id]["mw"] += loser_maps
        table[loser_id]["ml"] += winner_maps
        table[winner_id]["rw"] += rounds.get((m.match_id, winner_id), 0)
        table[winner_id]["rl"] += rounds.get((m.match_id, loser_id), 0)
        table[loser_id]["rw"] += rounds.get((m.match_id, loser_id), 0)
        table[loser_id]["rl"] += rounds.get((m.match_id, winner_id), 0)

    rows = []
    for tid, v in table.items():
        rows.append(
            StandingsRowOut(
                team_id=tid,
                team_name=names.get(tid),
                matches_played=v["played"],
                wins=v["wins"],
                losses=v["losses"],
                maps_won=v["mw"],
                maps_lost=v["ml"],
                rounds_won=v["rw"],
                rounds_lost=v["rl"],
                round_diff=v["rw"] - v["rl"],
                points=v["wins"] * WIN_POINTS,
            )
        )
    rows.sort(key=lambda r: (-r.points, -r.round_diff, -r.maps_won, r.team_name or ""))
    return StandingsOut(tournament=tournament, stage=stage, rows=rows)


# ---------------------------------------------------------------------------
# Head-to-head compare
# ---------------------------------------------------------------------------


@router.get("/compare", response_model=CompareOut)
async def compare(
    db: AsyncSession = Depends(get_db),
    team_a: str = Query(...),
    team_b: str = Query(...),
):
    """Head-to-head record between two teams: series, maps, rounds, first
    blood. `team_a`/`team_b` may be team ids or team names."""
    if team_a.lower() == team_b.lower():
        raise HTTPException(status_code=400, detail="Pick two different teams")

    def side_match(val: str):
        # word-start matching, not raw substring: "LOUD" must not hit
        # "Cloud9" (which contains "loud"), but "Evil Geniuses" should still
        # find "Evil Geniuses (1)" and "Geniuses" should find the team too.
        v = val.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        return or_(
            Match.team1_id == val,
            Match.team2_id == val,
            Match.team1_name.ilike(f"{v}%"),
            Match.team2_name.ilike(f"{v}%"),
            Match.team1_name.ilike(f"% {v}%"),
            Match.team2_name.ilike(f"% {v}%"),
        )

    def name_hits(name: Optional[str], val: str) -> bool:
        if not name:
            return False
        # val must start at a word boundary in the team name
        return bool(
            re.search(
                rf"(?<![a-z0-9]){re.escape(val.lower())}", name.lower()
            )
        )

    stmt = (
        select(Match)
        .where(side_match(team_a), side_match(team_b))
        .order_by(Match.scheduled_start.desc().nullslast(), Match.match_id.desc())
    )
    matches = (await db.execute(stmt)).scalars().all()

    # canonical ids resolved from whichever side the value landed on
    id_a = id_b = None
    for m in matches[:50]:
        for val, sink in ((team_a, "a"), (team_b, "b")):
            if str(m.team1_id) == val or name_hits(m.team1_name, val):
                if sink == "a":
                    id_a = id_a or str(m.team1_id)
                else:
                    id_b = id_b or str(m.team1_id)
            if str(m.team2_id) == val or name_hits(m.team2_name, val):
                if sink == "a":
                    id_a = id_a or str(m.team2_id)
                else:
                    id_b = id_b or str(m.team2_id)
    if id_a is None or id_b is None:
        # no meetings yet - still resolve ids/names from any match row
        probe = (
            await db.execute(
                select(Match).where(side_match(team_a)).limit(1)
            )
        ).scalar_one_or_none()
        if probe:
            if str(probe.team1_id) == team_a or name_hits(probe.team1_name, team_a):
                id_a = str(probe.team1_id)
            else:
                id_a = str(probe.team2_id)
        probe = (
            await db.execute(
                select(Match).where(side_match(team_b)).limit(1)
            )
        ).scalar_one_or_none()
        if probe:
            if str(probe.team1_id) == team_b or name_hits(probe.team1_name, team_b):
                id_b = str(probe.team1_id)
            else:
                id_b = str(probe.team2_id)
    id_a = id_a or team_a
    id_b = id_b or team_b

    out = CompareOut(team_a=id_a, team_b=id_b)
    if matches:
        m = matches[0]
        out.team_a_name = m.team1_name if str(m.team1_id) == id_a else m.team2_name
        out.team_b_name = m.team1_name if str(m.team1_id) == id_b else m.team2_name
    out.series_played = len(matches)
    if not matches:
        return out
    mids = [m.match_id for m in matches]

    game_rows = (
        await db.execute(
            select(Game.match_id, Game.winner_team_id, func.count())
            .where(Game.match_id.in_(mids))
            .group_by(Game.match_id, Game.winner_team_id)
        )
    ).all()
    score = defaultdict(lambda: [0, 0])
    match_by_id = {m.match_id: m for m in matches}
    for mid, winner, n in game_rows:
        m = match_by_id[mid]
        if winner is None:
            continue
        if str(winner) == str(m.team1_id):
            score[mid][0] += n
        elif str(winner) == str(m.team2_id):
            score[mid][1] += n

    round_rows = (
        await db.execute(
            select(Game.match_id, Round.winner_team_id, func.count())
            .join(Round, Round.game_id == Game.game_id)
            .where(Game.match_id.in_(mids), Round.winner_team_id.isnot(None))
            .group_by(Game.match_id, Round.winner_team_id)
        )
    ).all()
    round_tot = defaultdict(int)
    for _mid, winner, n in round_rows:
        round_tot[str(winner)] += n
    out.rounds_a_won = round_tot.get(id_a, 0)
    out.rounds_b_won = round_tot.get(id_b, 0)

    meetings = []
    for m in matches:
        s1, s2 = score.get(m.match_id, [0, 0])
        a_is_t1 = str(m.team1_id) == id_a
        a_won = (s1 > s2) if a_is_t1 else (s2 > s1)
        if s1 > s2:
            out.series_a_wins += 1 if a_is_t1 else 0
            out.series_b_wins += 0 if a_is_t1 else 1
        elif s2 > s1:
            out.series_a_wins += 0 if a_is_t1 else 1
            out.series_b_wins += 1 if a_is_t1 else 0
        out.maps_a_wins += s1 if a_is_t1 else s2
        out.maps_b_wins += s2 if a_is_t1 else s1
        meetings.append(
            {
                "match_id": m.match_id,
                "tournament": m.tournament,
                "stage": m.stage,
                "scheduled_start": m.scheduled_start.isoformat()
                if isinstance(m.scheduled_start, datetime)
                else None,
                "score_a": s1 if a_is_t1 else s2,
                "score_b": s2 if a_is_t1 else s1,
                "winner_a": a_won if (s1 != s2) else None,
            }
        )
    out.matches = meetings

    # first-blood edge across their meetings
    fb_rows = (
        await db.execute(
            select(RoundStat.first_blood_killer_team_id, func.count())
            .where(
                RoundStat.match_id.in_(mids),
                RoundStat.first_blood_killer_team_id.in_([id_a, id_b]),
            )
            .group_by(RoundStat.first_blood_killer_team_id)
        )
    ).all()
    for tid, n in fb_rows:
        if str(tid) == id_a:
            out.first_blood_a = n
        elif str(tid) == id_b:
            out.first_blood_b = n
    return out
