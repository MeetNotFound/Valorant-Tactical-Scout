"""ML endpoints: model card, per-round prediction, playback ribbon, insights.

All four routes answer from in-memory state (the model trains in a
background thread at startup), so none of them can hold up page load:
until the first fit lands they return ``ready: false`` and the frontend
renders its placeholder instead of a spinner.
"""

import logging
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db
from app.ml import model as ml
from app.models.sql_models import Game, Map, Match, Round, RoundStat, Roster
from app.schemas.api_schemas import (
    ContributionOut,
    CounterfactualOut,
    GameMLOut,
    GameRoundPoint,
    InsightsOut,
    MLFact,
    ModelStatusOut,
    RibbonOut,
    RibbonPoint,
    RoundMLOut,
)
from api.v1.endpoints.timeline import _rounds_for

logger = logging.getLogger("ml.api")

router = APIRouter()

# playback ribbon resolution: 0.5s sampling across the round
RIBBON_STEP = 0.5


def _feature_tuple(rs: RoundStat, map_id: Optional[str]) -> tuple:
    """RoundStat row in the exact column order model.row_to_features expects."""
    return (
        rs.round_number,
        rs.attacker_loadout,
        rs.defender_loadout,
        rs.attacker_networth,
        rs.defender_networth,
        rs.first_blood_killer_team_id,
        rs.attacker_team_id,
        rs.planter_team_id,
        rs.attacker_won,
        map_id,
    )


@router.get("/model", response_model=ModelStatusOut)
async def get_model_status():
    """Model card: readiness, holdout metrics, training freshness."""
    ml.ensure_fresh()
    return ModelStatusOut(**ml.status())


async def _resolve_game(
    db: AsyncSession,
    game_id: Optional[str],
    map_id: Optional[str],
    match_id: Optional[int],
):
    """Same scoping rules as /timeline: explicit game wins, otherwise the
    latest match's game on the map (or the focused match's own game)."""
    if game_id:
        return (
            await db.execute(select(Game).where(Game.game_id == game_id))
        ).scalar_one_or_none()
    if not map_id:
        return None
    stmt = select(Game).join(Map, Game.map_id == Map.map_id).where(
        Map.map_id.ilike(map_id)
    )
    if match_id is not None:
        stmt = stmt.where(Game.match_id == match_id)
    stmt = stmt.order_by(Game.match_id.desc()).limit(1)
    return (await db.execute(stmt)).scalar_one_or_none()


@router.get("/round", response_model=RoundMLOut)
async def get_round_ml(
    db: AsyncSession = Depends(get_db),
    game_id: Optional[str] = Query(None),
    map_id: Optional[str] = Query(None, description="e.g. Ascent (workspace scope)"),
    round_number: int = Query(..., ge=1, le=60),
    match_id: Optional[int] = Query(None),
):
    """Baseline win probability for a round + what moved it + what-ifs."""
    ml.ensure_fresh()
    game = await _resolve_game(db, game_id, map_id, match_id)
    if game is None:
        raise HTTPException(status_code=404, detail="Game not found")
    game_id = game.game_id

    row = (
        await db.execute(
            select(RoundStat, Game.map_id)
            .join(Game, RoundStat.game_id == Game.game_id)
            .where(
                RoundStat.game_id == game_id,
                RoundStat.round_number == round_number,
            )
        )
    ).first()

    st = ml.status()
    out = RoundMLOut(
        ready=st["ready"],
        reason=st["reason"],
        game_id=game_id,
        round_number=round_number,
        map_id=row[1] if row else game.map_id,
        n_samples=st["n_samples"],
        auc=st["auc"],
    )
    if not st["ready"]:
        return out

    if row is not None:
        rs, map_for_feats = row
        out.attacker_team_id = rs.attacker_team_id
        out.defender_team_id = rs.defender_team_id
        out.winner_team_id = rs.winner_team_id
        feats = ml.row_to_features(_feature_tuple(rs, map_for_feats))
    else:
        # round never backfilled into round_stats: hold economics neutral and
        # let round number + map carry the prediction
        feats = {
            "loadout_delta": 0,
            "networth_delta": 0,
            "round_number": round_number,
            "fb_adv": 0,
            "planted": 0,
            "map_id": game.map_id,
        }

    p = ml.predict(feats)
    if p is None:  # pragma: no cover - ready implies a fitted model
        return out
    out.p_attacker = p
    out.p_defender = 1.0 - p
    out.contributions = [
        ContributionOut(**c) for c in ml.contributions(feats)
    ]
    out.counterfactuals = [
        CounterfactualOut(**c) for c in ml.counterfactuals(feats)
    ]
    return out


@router.get("/game", response_model=GameMLOut)
async def get_game_curve(
    db: AsyncSession = Depends(get_db),
    game_id: Optional[str] = Query(None),
    map_id: Optional[str] = Query(None),
    match_id: Optional[int] = Query(None),
):
    """The whole match as the model reads it: one baseline probability per
    round, with what actually happened - powers the ribbon over the round
    scrubber."""
    ml.ensure_fresh()
    st = ml.status()
    game = await _resolve_game(db, game_id, map_id, match_id)
    if game is None:
        raise HTTPException(status_code=404, detail="Game not found")

    rows = (
        await db.execute(
            select(RoundStat)
            .where(RoundStat.game_id == game.game_id)
            .order_by(RoundStat.round_number)
        )
    ).scalars().all()

    out = GameMLOut(
        ready=st["ready"],
        game_id=game.game_id,
        map_id=game.map_id,
        n_samples=st["n_samples"],
        auc=st["auc"],
    )
    if not st["ready"]:
        return out
    for rs in rows:
        feats = ml.row_to_features(_feature_tuple(rs, game.map_id))
        p = ml.predict(feats)
        if p is None:
            continue
        out.points.append(
            GameRoundPoint(
                round=rs.round_number,
                p=round(p, 4),
                # model said attacker / reality: attacker won
                predicted_attacker=bool(p >= 0.5),
                attacker_won=bool(rs.attacker_won) if rs.attacker_won is not None else None,
            )
        )
    return out


@router.get("/ribbon", response_model=RibbonOut)
async def get_round_ribbon(
    db: AsyncSession = Depends(get_db),
    game_id: Optional[str] = Query(None),
    map_id: Optional[str] = Query(None),
    round_number: int = Query(..., ge=1, le=60),
    match_id: Optional[int] = Query(None),
):
    """P(attacker wins) sampled across the round as events unfold.

    The line moves when the round's story moves: first blood flips it one
    way, the plant flips it back - the same events the 3D replay shows,
    read through the model at the playhead.
    """
    ml.ensure_fresh()
    st = ml.status()

    game = await _resolve_game(db, game_id, map_id, match_id)
    if game is None:
        raise HTTPException(status_code=404, detail="Game not found")
    game_id = game.game_id

    roster = (
        await db.execute(
            select(Roster.player_id, Roster.team_id).where(Roster.game_id == game_id)
        )
    ).all()
    player_team = {str(p): str(t) for p, t in roster}

    rs = (
        await db.execute(
            select(RoundStat).where(
                RoundStat.game_id == game_id,
                RoundStat.round_number == round_number,
            )
        )
    ).scalar_one_or_none()

    # attacker side: round_stats when present, else rounds.side + match teams
    attacker_team: Optional[str] = rs.attacker_team_id if rs else None
    if attacker_team is None:
        fallback = (
            await db.execute(
                select(Round, Match.team1_id, Match.team2_id)
                .join(Game, Round.game_id == Game.game_id)
                .join(Match, Game.match_id == Match.match_id)
                .where(Game.game_id == game_id, Round.round_number == round_number)
            )
        ).first()
        if fallback is not None:
            rnd, team1, team2 = fallback
            if rnd.side == "attack":
                attacker_team = team1
            elif rnd.side == "defend":
                attacker_team = team2

    try:
        rounds = _rounds_for(game.match_id, game_id, list(player_team))
    except FileNotFoundError:
        raise HTTPException(
            status_code=404,
            detail=f"Event file for match {game.match_id} not found",
        )
    rec = rounds.get(round_number)
    if rec is None:
        raise HTTPException(status_code=404, detail="No telemetry for this round")
    duration = float(rec["duration"] or 0)

    # event clock: first kill = first blood, plant = spike down
    fb_t: Optional[float] = None
    fb_team: Optional[str] = None
    plant_t: Optional[float] = None
    for e in rec["events"]:
        if e["type"] == "kill" and fb_t is None:
            fb_t = float(e["t"])
            fb_team = player_team.get(str(e.get("player_id") or ""))
        elif e["type"] == "plant" and plant_t is None:
            plant_t = float(e["t"])

    if rs is not None:
        base_feats = ml.row_to_features(_feature_tuple(rs, game.map_id))
    else:
        # no economy backfill for this round: hold economics at the mean
        base_feats = {
            "loadout_delta": 0,
            "networth_delta": 0,
            "round_number": round_number,
            "fb_adv": 0,
            "planted": 0,
            "map_id": game.map_id,
        }

    def fb_adv_at(t: float) -> int:
        if fb_t is None or t < fb_t or fb_team is None or attacker_team is None:
            return 0
        return 1 if fb_team == str(attacker_team) else -1

    out = RibbonOut(
        ready=st["ready"],
        reason=st["reason"],
        game_id=game_id,
        round_number=round_number,
        duration_s=duration,
        fb_t=fb_t,
        plant_t=plant_t,
    )
    if not st["ready"] or duration <= 0:
        return out

    points: List[RibbonPoint] = []
    t = 0.0
    while t <= duration + 1e-9:
        feats = dict(base_feats)
        feats["fb_adv"] = fb_adv_at(t)
        feats["planted"] = 1 if plant_t is not None and t >= plant_t else 0
        p = ml.predict(feats)
        if p is not None:
            points.append(RibbonPoint(t=round(t, 2), p=round(p, 4)))
        t += RIBBON_STEP
    out.points = points
    out.baseline_p = points[-1].p if points else None
    return out


@router.get("/insights", response_model=InsightsOut)
async def get_insights(
    db: AsyncSession = Depends(get_db),
    team: str = Query(..., description="Team name, e.g. Cloud9"),
):
    """Server-computed team readout: first-blood lift, buy-tier and side rates.

    Everything here is derived from round_stats on every call, so the
    overview narrative regenerates the moment new data lands - no cached
    copy of a sentence to go stale.
    """
    ml.ensure_fresh()
    st = ml.status()
    model_card = ModelStatusOut(**st)

    id_rows = (
        await db.execute(
            select(
                Match.team1_id,
                Match.team2_id,
                Match.team1_name,
                Match.team2_name,
            )
            .where(
                or_(
                    Match.team1_name.ilike(f"%{team}%"),
                    Match.team2_name.ilike(f"%{team}%"),
                )
            )
            .limit(50)
        )
    ).all()
    # only the id that carries the requested name - the opponent's id must not
    # count as "the team" or every fact reads as "either side of its matches"
    ids = set()
    for t1, t2, n1, n2 in id_rows:
        if t1 and n1 and team.lower() in n1.lower():
            ids.add(str(t1))
        if t2 and n2 and team.lower() in n2.lower():
            ids.add(str(t2))
    if not ids:
        return InsightsOut(ready=st["ready"], team=team, rounds=0, facts=[], model=model_card)
    idset = ids

    rows = (
        await db.execute(
            select(
                RoundStat.winner_team_id,
                RoundStat.first_blood_killer_team_id,
                RoundStat.attacker_team_id,
                RoundStat.attacker_loadout,
                RoundStat.defender_loadout,
            ).where(
                or_(
                    RoundStat.attacker_team_id.in_(ids),
                    RoundStat.defender_team_id.in_(ids),
                )
            )
        )
    ).all()

    def is_team(v) -> bool:
        return v is not None and str(v) in idset

    n = len(rows)
    facts: List[MLFact] = []

    # first blood: win rate when the team opens vs when it gets opened on
    fb_for = [r for r in rows if r[1] is not None and is_team(r[1])]
    fb_against = [r for r in rows if r[1] is not None and not is_team(r[1])]
    if len(fb_for) >= 20 and len(fb_against) >= 20:
        rate_for = sum(1 for r in fb_for if is_team(r[0])) / len(fb_for)
        rate_against = sum(1 for r in fb_against if is_team(r[0])) / len(fb_against)
        lift = (rate_for - rate_against) * 100
        facts.append(
            MLFact(
                key="first_blood",
                label="First blood",
                value=f"{lift:+.0f} pp",
                detail=(
                    f"{rate_for:.0%} win with the opener vs "
                    f"{rate_against:.0%} without · {len(fb_for) + len(fb_against)} rounds"
                ),
            )
        )

    # buy tiers: the team's own loadout that round
    tiers = {"full": [], "force": [], "eco": []}
    sides = {"attack": [], "defend": []}
    for winner, _fb, attacker, atk_load, def_load in rows:
        team_is_attacker = is_team(attacker)
        if team_is_attacker:
            own = atk_load
        else:
            own = def_load
        if own is not None:
            if own >= ml.FULL_BUY:
                tiers["full"].append(winner)
            elif own >= ml.FORCE_BUY:
                tiers["force"].append(winner)
            else:
                tiers["eco"].append(winner)
        if attacker is not None:
            sides["attack" if team_is_attacker else "defend"].append(winner)

    tier_labels = {"full": "Full buy", "force": "Force buy", "eco": "Eco"}
    for key in ("full", "force", "eco"):
        winners = tiers[key]
        if len(winners) >= 50:
            rate = sum(1 for w in winners if is_team(w)) / len(winners)
            facts.append(
                MLFact(
                    key=f"tier_{key}",
                    label=tier_labels[key],
                    value=f"{rate:.0%}",
                    detail=f"{len(winners):,} rounds at this buy",
                )
            )

    for side in ("attack", "defend"):
        winners = sides[side]
        if len(winners) >= 50:
            rate = sum(1 for w in winners if is_team(w)) / len(winners)
            facts.append(
                MLFact(
                    key=f"side_{side}",
                    label=f"{side.title()} side",
                    value=f"{rate:.0%}",
                    detail=f"{len(winners):,} rounds on {side}",
                )
            )

    return InsightsOut(
        ready=st["ready"],
        team=team,
        rounds=n,
        facts=facts[:5],
        model=model_card,
    )
