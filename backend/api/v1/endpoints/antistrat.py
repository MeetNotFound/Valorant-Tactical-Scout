"""Anti-strat recommendations: a small rules engine over rounds, rosters and
Operator buys that turns raw rows into plain-language findings for a team.

Every rule follows the same shape: slice the team's rounds, compute a rate,
attach a severity. No model, no magic - just the numbers a coach would ask
for first (side split, pistols, post-plants, map pool, Operator usage).
"""

from typing import Dict, List, Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db
from app.models.sql_models import (
    Game,
    Match,
    OperatorTendency,
    Player,
    Round,
    Roster,
)
from app.schemas.api_schemas import AntiStratFinding, AntiStratOut

router = APIRouter()


def _rate(won: int, total: int) -> Optional[float]:
    return round(100.0 * won / total, 1) if total else None


def _sev(pct: Optional[float], good: float = 55.0, warn: float = 42.0) -> str:
    if pct is None:
        return "info"
    if pct >= good:
        return "good"
    if pct <= warn:
        return "warn"
    return "info"


def _record(won: int, total: int) -> str:
    return f"{won}-{total - won} ({_rate(won, total)}%)"


@router.get("", response_model=AntiStratOut)
async def get_antistrat(
    team: Optional[str] = Query(
        None, description="Team name (exact, case-insensitive). Omit for the"
        " overall team-1 perspective."
    ),
    match_id: Optional[int] = Query(
        None, description="Scope every rule to this one match (match focus)."
    ),
    db: AsyncSession = Depends(get_db),
):
    # --- round ledger: one row per round with its match context ------------
    stmt = (
        select(
            Round.round_number,
            Round.side,
            Round.winner_team_id,
            Round.bomb_planted,
            Game.map_id,
            Match.team1_id,
            Match.team2_id,
            Match.team1_name,
            Match.team2_name,
        )
        .select_from(Round)
        .join(Game, Round.game_id == Game.game_id)
        .join(Match, Game.match_id == Match.match_id)
    )
    if match_id is not None:
        stmt = stmt.where(Game.match_id == match_id)
    if team:
        stmt = stmt.where(
            or_(
                Match.team1_name.ilike(team),
                Match.team2_name.ilike(team),
            )
        )
    rows = (await db.execute(stmt)).all()

    findings: List[AntiStratFinding] = []
    if not rows:
        scope = (
            f"match {match_id}" if match_id is not None else None
        )
        subject = scope or (f"team '{team}'" if team else "the dataset")
        return AntiStratOut(
            team=team,
            findings=[
                AntiStratFinding(
                    key="sample",
                    title="No rounds found",
                    detail=(
                        f"No ingested rounds match {subject}. Pick a team"
                        " from the dropdown, or wait for the ETL to finish."
                    ),
                    severity="info",
                )
            ],
        )

    def perspective(r) -> bool:
        """True when the analysed side is team1 of that match."""
        if not team:
            return True
        return (r.team1_name or "").lower() == team.lower()

    def won(r) -> bool:
        tid = r.team1_id if perspective(r) else r.team2_id
        return r.winner_team_id is not None and str(r.winner_team_id) == str(tid)

    def side_of(r) -> Optional[str]:
        """The analysed team's side this round (`Round.side` is team1's)."""
        if r.side is None:
            return None
        if perspective(r):
            return r.side
        return "defend" if r.side == "attack" else "attack"

    who = f"{team}" if team else "team 1"

    # --- rule 1: side split ------------------------------------------------
    atk = [r for r in rows if side_of(r) == "attack"]
    dfd = [r for r in rows if side_of(r) == "defend"]
    atk_w = sum(1 for r in atk if won(r))
    dfd_w = sum(1 for r in dfd if won(r))
    atk_p, dfd_p = _rate(atk_w, len(atk)), _rate(dfd_w, len(dfd))
    if atk or dfd:
        detail = (
            f"Attack {_record(atk_w, len(atk))} vs Defend"
            f" {_record(dfd_w, len(dfd))}."
        )
        weak = None
        if atk_p is not None and dfd_p is not None:
            if abs(atk_p - dfd_p) >= 12:
                weak = "attack" if atk_p < dfd_p else "defend"
                detail += (
                    f" Weakest side: {weak} at "
                    f"{min(atk_p, dfd_p)}% - expect opponents to spam it."
                )
        findings.append(
            AntiStratFinding(
                key="side",
                title="Side win rate",
                detail=detail,
                severity=(
                    "warn"
                    if weak and min(atk_p or 0, dfd_p or 0) <= 42
                    else _sev(min(atk_p or 0, dfd_p or 0))
                ),
                value=min(atk_p or 0, dfd_p or 0),
            )
        )

    # --- rule 2: pistol rounds (1 and 13, plus OT openers 25+) -------------
    pistols = [r for r in rows if r.round_number in (1, 13)]
    pis_w = sum(1 for r in pistols if won(r))
    if pistols:
        findings.append(
            AntiStratFinding(
                key="pistol",
                title="Pistol rounds",
                detail=(
                    f"{who} takes {_record(pis_w, len(pistols))} in pistol"
                    " rounds (1 / 13). Full-buy conversion depends on it."
                ),
                severity=_sev(_rate(pis_w, len(pistols)), good=60, warn=40),
                value=_rate(pis_w, len(pistols)),
            )
        )

    # --- rule 3: post-plant / retake conversion ----------------------------
    our_atk_plant = [r for r in atk if r.bomb_planted]
    our_dfd_plant = [r for r in dfd if r.bomb_planted]
    if our_atk_plant or our_dfd_plant:
        parts = []
        sev_vals: List[float] = []
        if our_atk_plant:
            w = sum(1 for r in our_atk_plant if won(r))
            p = _rate(w, len(our_atk_plant))
            sev_vals.append(p or 0)
            parts.append(f"Planting: {_record(w, len(our_atk_plant))}")
        if our_dfd_plant:
            w = sum(1 for r in our_dfd_plant if won(r))
            p = _rate(w, len(our_dfd_plant))
            sev_vals.append(p or 0)
            parts.append(f"Spike down against you: {_record(w, len(our_dfd_plant))}")
        findings.append(
            AntiStratFinding(
                key="postplant",
                title="Post-plant conversion",
                detail=(
                    "When the spike is in play: "
                    + "; ".join(parts)
                    + "."
                ),
                severity=_sev(min(sev_vals) if sev_vals else None),
                value=min(sev_vals) if sev_vals else None,
            )
        )

    # --- rule 4: map pool --------------------------------------------------
    by_map: Dict[str, List] = {}
    for r in rows:
        by_map.setdefault(r.map_id or "unknown", []).append(r)
    if len(by_map) > 1:
        stats = []
        for m, mrs in by_map.items():
            if len(mrs) < 3:
                continue
            w = sum(1 for r in mrs if won(r))
            stats.append((m, _rate(w, len(mrs)) or 0.0, len(mrs), w))
        if stats:
            stats.sort(key=lambda s: s[1])
            worst, w_pct, w_n, w_w = stats[0]
            best, b_pct, b_n, b_w = stats[-1]
            findings.append(
                AntiStratFinding(
                    key="maps",
                    title="Map pool",
                    detail=(
                        f"Weakest: {worst} {_record(w_w, w_n)}."
                        f" Strongest: {best} {_record(b_w, b_n)}."
                        " Ban the weak map or drill its defaults."
                    ),
                    severity="warn" if w_pct <= 40 else "info",
                    value=w_pct,
                )
            )

    # --- rule 5: Operator impact ------------------------------------------
    op_stmt = (
        select(
            OperatorTendency.round_id,
            Round.winner_team_id,
            Round.round_number,
            Game.map_id,
            Match.team1_id,
            Match.team2_id,
            Match.team1_name,
            Match.team2_name,
        )
        .select_from(OperatorTendency)
        .join(Round, OperatorTendency.round_id == Round.round_id)
        .join(Game, Round.game_id == Game.game_id)
        .join(Match, Game.match_id == Match.match_id)
        .join(Player, Player.player_id == OperatorTendency.player_id)
        .distinct()
    )
    if match_id is not None:
        op_stmt = op_stmt.where(Game.match_id == match_id)
    if team:
        # only the team's own op holders - otherwise an opponent's op would
        # count as "your" op round
        op_stmt = op_stmt.where(
            or_(Match.team1_name.ilike(team), Match.team2_name.ilike(team))
        ).where(Player.latest_team_name.ilike(team))
    op_rows = (await db.execute(op_stmt)).all()
    if op_rows:
        # distinct rounds, won, from the same perspective as the ledger
        seen = set()
        op_won = 0
        for r in op_rows:
            if r.round_id in seen:
                continue
            seen.add(r.round_id)
            tid = r.team1_id if perspective(r) else r.team2_id
            if str(r.winner_team_id) == str(tid):
                op_won += 1
        findings.append(
            AntiStratFinding(
                key="operator",
                title="Operator impact",
                detail=(
                    (
                        "Rounds where your team held an Operator:"
                        if team
                        else "Rounds with an Operator in play:"
                    )
                    + f" {_record(op_won, len(seen))}."
                    " High win rate = lean into op rounds; low = the op is"
                    " bleeding economy."
                ),
                severity=_sev(_rate(op_won, len(seen))),
                value=_rate(op_won, len(seen)),
            )
        )

    # --- rule 6: who actually buys the op ---------------------------------
    op_user_stmt = (
        select(
            OperatorTendency.player_id,
            Player.name,
            func.count(func.distinct(OperatorTendency.round_id)).label("op_r"),
        )
        .join(Player, Player.player_id == OperatorTendency.player_id)
        .group_by(OperatorTendency.player_id, Player.name)
    )
    played_stmt = (
        select(
            Roster.player_id,
            Player.name,
            func.count(Round.round_id).label("played"),
        )
        .select_from(Roster)
        .join(Player, Player.player_id == Roster.player_id)
        .join(Game, Game.game_id == Roster.game_id)
        .join(Round, Round.game_id == Game.game_id)
        .group_by(Roster.player_id, Player.name)
    )
    if match_id is not None:
        # both rules count rounds: pin them to the focused match's games
        op_user_stmt = (
            op_user_stmt.join(
                Round, OperatorTendency.round_id == Round.round_id
            )
            .join(Game, Round.game_id == Game.game_id)
            .where(Game.match_id == match_id)
        )
        played_stmt = played_stmt.where(Game.match_id == match_id)
    if team:
        op_user_stmt = op_user_stmt.where(Player.latest_team_name.ilike(team))
        played_stmt = played_stmt.where(Player.latest_team_name.ilike(team))
    op_users = {
        r.player_id: (r.name, int(r.op_r))
        for r in (await db.execute(op_user_stmt)).all()
    }
    played = {
        r.player_id: (r.name, int(r.played))
        for r in (await db.execute(played_stmt)).all()
    }
    buy_lines = []
    for pid, (pname, op_r) in sorted(
        op_users.items(), key=lambda kv: kv[1][1], reverse=True
    )[:3]:
        total = played.get(pid, (pname, 0))[1]
        if total and op_r:
            buy_lines.append(
                f"{pname or pid} buys in {_rate(op_r, total)}% of rounds"
                f" ({op_r}/{total})"
            )
    if buy_lines:
        findings.append(
            AntiStratFinding(
                key="opusers",
                title="Operator users",
                detail=(
                    "; ".join(buy_lines)
                    + ". Track these players' economy to time your own op."
                ),
                severity="info",
            )
        )

    # --- rule 7: sample size honesty --------------------------------------
    findings.append(
        AntiStratFinding(
            key="sample",
            title="Sample size",
            detail=(
                f"{len(rows)} rounds analysed for {who}."
                + (
                    ""
                    if len(rows) >= 30
                    else " Small sample - treat every rate above as a hint,"
                    " not a pattern."
                )
            ),
            severity="info",
            value=float(len(rows)),
        )
    )

    return AntiStratOut(team=team, findings=findings)
