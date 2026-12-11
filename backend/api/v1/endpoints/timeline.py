"""Round playback timeline: GRID event feed -> per-round frames + events.

The rounds table only stores *outcomes* (winner, planted). Watching a round
play out needs the raw positions the feed carries in every event's
`seriesState`, so this endpoint streams the match's .zst event file once,
extracts every round of the requested game in a single pass, and caches the
result - subsequent rounds answer from memory (the play button walks rounds
one after another, so re-parsing per round would stutter).
"""

import json
import logging
import os
import threading
from datetime import datetime
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import zstandard
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db
from app.models.sql_models import Game, Map, Player, Roster, Round
from app.schemas.api_schemas import (
    TimelineEventOut,
    TimelineFrameOut,
    TimelineOut,
    TimelinePlayerOut,
)

logger = logging.getLogger("timeline")

router = APIRouter()

DATA_DIR = Path(os.environ.get("DATA_DIR", "/data/grid"))
# The feed's position snapshots land every 0.3-4s; anything tighter just
# duplicates the previous sample.
SAMPLE_INTERVAL = 0.25

_CACHE: Dict[Tuple[int, str], Dict[int, dict]] = {}
_LOCK = threading.Lock()


def _read_jsonl_zst(path: Path):
    dctx = zstandard.ZstdDecompressor()
    with open(path, "rb") as f:
        with dctx.stream_reader(f) as reader:
            text = reader.read().decode("utf-8")
    for line in text.splitlines():
        line = line.strip()
        if line:
            yield json.loads(line)


def _ts(value: str) -> float:
    return datetime.fromisoformat(str(value).replace("Z", "+00:00")).timestamp()


def _categorise_ability(name: str) -> str:
    """Coarse ability class (same table the ETL uses)."""
    n = (name or "").lower()
    if any(k in n for k in ("smoke", "cover", "cloud", "dim", "zone", "harbor", "cascade")):
        return "smoke"
    if any(k in n for k in ("flash", "blind", "curve", "leer", "paranoia", "dizzy")):
        return "flash"
    if any(k in n for k in ("trap", "wire", "snare", "molly", "incendiary", "paint", "fire", "nanoswarm", "moth")):
        return "stall"
    if any(k in n for k in ("drone", "reveal", "recon", "dart", "scan", "haunt", "seek")):
        return "recon"
    if any(k in n for k in ("wall", "barrage", "orb", "rush")):
        return "wall"
    return "ability"


def _ability_name_from_event(event: dict) -> Optional[str]:
    """The feed does not name the cast ability directly; the actor's ability
    list marks the one that just went on cooldown."""
    abilities = (
        ((event.get("actor") or {}).get("state") or {})
        .get("game", {})
        .get("abilities")
        or []
    )
    for a in abilities:
        if a.get("ready") is False:
            return a.get("name") or a.get("id")
    if abilities:
        return abilities[0].get("name") or abilities[0].get("id")
    return ((event.get("target") or {}).get("id")) or None


def _event_position(event: dict) -> Optional[tuple]:
    pos = ((event.get("actor") or {}).get("state") or {}).get("game", {}).get("position")
    if pos and "x" in pos and "y" in pos:
        try:
            return (float(pos["x"]), float(pos["y"]))
        except (TypeError, ValueError):
            return None
    return None


def _load_supplement(match_id: int) -> Dict[str, dict]:
    path = DATA_DIR / "val-ability-supplements" / f"{match_id}.jsonl.zst"
    if not path.exists():
        return {}
    out: Dict[str, dict] = {}
    try:
        for env in _read_jsonl_zst(path):
            geid = env.get("grid_event_id")
            if geid:
                out[geid] = env
    except Exception as exc:  # supplement is optional enrichment
        logger.warning("Supplement read failed for %s: %s", match_id, exc)
    return out


def _extract_match(
    match_id: int, game_id: str, player_ids: List[str]
) -> Dict[int, dict]:
    """One pass over the event file -> {round_number: round payload}."""
    events_path = DATA_DIR / "val" / f"events_{match_id}_grid.jsonl.zst"
    if not events_path.exists():
        raise FileNotFoundError(str(events_path))

    supplement = _load_supplement(match_id)
    rounds: Dict[int, dict] = {}
    cur_num: Optional[int] = None
    cur: Optional[dict] = None
    current_game: Optional[str] = None
    # last known GRID position per player (frames + event anchors)
    last_pos: Dict[str, tuple] = {}
    # last known aim direction per player (horizontal x/y of `view`)
    last_view: Dict[str, tuple] = {}
    last_sample = 0.0
    last_ts = 0.0

    def close_round(end_ts: float) -> None:
        nonlocal cur, cur_num
        if cur is not None:
            cur["end"] = end_ts
            cur = None
            cur_num = None

    for env in _read_jsonl_zst(events_path):
        try:
            ts = _ts(env.get("occurredAt"))
        except (TypeError, ValueError):
            continue
        last_ts = ts

        for event in env.get("events") or []:
            etype = event.get("type", "")
            state = event.get("seriesState") or {}
            games = state.get("games") or []
            game = games[-1] if games else None
            if game and game.get("id"):
                current_game = game["id"]

            # Everything below is scoped to the requested game.
            if current_game != game_id:
                continue

            # --- round lifecycle -------------------------------------------
            if etype == "round-started-freezetime":
                num = ((event.get("actor") or {}).get("state") or {}).get(
                    "sequenceNumber"
                )
                if num is None:
                    continue
                num = int(num)
                if cur is not None and cur_num != num:
                    close_round(ts)
                if cur is None:
                    cur = {
                        "start": ts,
                        "end": None,
                        "frames": [],
                        "events": [],
                        "winner": None,
                        "planted": False,
                    }
                    rounds[num] = cur
                    last_sample = 0.0
                cur_num = num
                continue

            if cur is None:
                continue

            if etype in ("team-won-round", "game-ended-round"):
                num = ((event.get("target") or {}).get("state") or {}).get(
                    "sequenceNumber"
                )
                if num is None or int(num) == cur_num:
                    if etype == "team-won-round":
                        winner = (event.get("actor") or {}).get("id")
                        if winner:
                            cur["winner"] = winner
                    if num is not None and int(num) == cur_num:
                        close_round(ts)
                continue

            t = ts - cur["start"]

            # --- aim vector ------------------------------------------------
            # The feed never carries a player `view`; ability supplements do
            # (caster's view at cast time). Hold it as the player's last known
            # aim until their next cast so frames can draw pre-aim rays.
            if etype == "player-used-ability":
                supp = supplement.get(event.get("id") or "") or {}
                sv = (supp.get("interpolated") or {}).get("view") or {}
                spid = supp.get("player_id")
                if spid is not None and "x" in sv and "y" in sv:
                    try:
                        last_view[str(spid)] = (float(sv["x"]), float(sv["y"]))
                    except (TypeError, ValueError):
                        pass

            # --- position frames ------------------------------------------
            if game is not None and ts - last_sample >= SAMPLE_INTERVAL:
                positions: Dict[str, tuple] = {}
                views: Dict[str, tuple] = {}
                for team in game.get("teams") or []:
                    for pl in team.get("players") or []:
                        pos = pl.get("position")
                        if pos and "x" in pos and "y" in pos:
                            try:
                                positions[str(pl["id"])] = (
                                    float(pos["x"]),
                                    float(pos["y"]),
                                )
                            except (TypeError, ValueError):
                                pass
                        view = pl.get("view") or {}
                        if "x" in view and "y" in view:
                            try:
                                views[str(pl["id"])] = (
                                    float(view["x"]),
                                    float(view["y"]),
                                )
                            except (TypeError, ValueError):
                                pass
                if positions:
                    last_pos.update(positions)
                    last_view.update(views)
                    last_sample = ts
                    flat: List[Optional[float]] = []
                    flat_v: List[Optional[float]] = []
                    for pid in player_ids:
                        xy = last_pos.get(pid)
                        flat.extend([xy[0], xy[1]] if xy else [None, None])
                        vv = last_view.get(pid)
                        flat_v.extend([vv[0], vv[1]] if vv else [None, None])
                    cur["frames"].append(
                        {"t": round(max(0.0, t), 3), "p": flat, "v": flat_v}
                    )

            # --- in-round actions -----------------------------------------
            actor_id = str((event.get("actor") or {}).get("id") or "") or None
            target_id = str((event.get("target") or {}).get("id") or "") or None

            if etype == "player-used-ability":
                supp = supplement.get(event.get("id") or "", {})
                ability = supp.get("ability") or _ability_name_from_event(event)
                pos = None
                interp = supp.get("interpolated") or {}
                spos = interp.get("position") or {}
                if "x" in spos and "y" in spos:
                    pos = (float(spos["x"]), float(spos["y"]))
                if pos is None:
                    pos = _event_position(event)
                if pos is None and actor_id:
                    pos = last_pos.get(actor_id)
                cur["events"].append(
                    {
                        "t": round(t, 3),
                        "type": "ability",
                        "player_id": actor_id or supp.get("player_id"),
                        "ability": ability,
                        "category": _categorise_ability(ability or ""),
                        "x": pos[0] if pos else None,
                        "y": pos[1] if pos else None,
                    }
                )
                continue

            if etype == "player-killed-player":
                pos = last_pos.get(target_id or "") or last_pos.get(actor_id or "")
                cur["events"].append(
                    {
                        "t": round(t, 3),
                        "type": "kill",
                        "player_id": actor_id,
                        "target_id": target_id,
                        "x": pos[0] if pos else None,
                        "y": pos[1] if pos else None,
                    }
                )
                continue

            if etype == "player-completed-plantBomb":
                cur["planted"] = True
                pos = _event_position(event)
                if pos is None and actor_id:
                    pos = last_pos.get(actor_id)
                cur["events"].append(
                    {
                        "t": round(t, 3),
                        "type": "plant",
                        "player_id": actor_id,
                        "x": pos[0] if pos else None,
                        "y": pos[1] if pos else None,
                    }
                )
                continue

            if etype in (
                "player-completed-beginDefuseBomb",
                "player-completed-defuseBomb",
            ):
                pos = _event_position(event)
                if pos is None and actor_id:
                    pos = last_pos.get(actor_id)
                cur["events"].append(
                    {
                        "t": round(t, 3),
                        "type": "defuse",
                        "player_id": actor_id,
                        "x": pos[0] if pos else None,
                        "y": pos[1] if pos else None,
                    }
                )
                continue

    if cur is not None:
        close_round(last_ts)

    # Normalise: duration, sorted events, drop empty rounds.
    out: Dict[int, dict] = {}
    for num, rec in rounds.items():
        if rec["end"] is None or rec["end"] <= rec["start"]:
            continue
        rec["events"].sort(key=lambda e: e["t"])
        rec["duration"] = round(rec["end"] - rec["start"], 3)
        out[num] = rec
    return out


def _rounds_for(match_id: int, game_id: str, player_ids: List[str]) -> Dict[int, dict]:
    # Key on the game as well as the match: one match carries two games
    # (Ascent + Pearl), and caching by match alone served Ascent's rounds
    # for Pearl's map.
    key: Tuple[int, str] = (match_id, game_id)
    with _LOCK:
        cached = _CACHE.get(key)
        if cached is not None:
            return cached
        rounds = _extract_match(match_id, game_id, player_ids)
        _CACHE[key] = rounds
        logger.info(
            "Timeline cache: match %s game %s -> %d rounds",
            match_id,
            game_id,
            len(rounds),
        )
        return rounds


@router.get("", response_model=TimelineOut)
async def get_timeline(
    db: AsyncSession = Depends(get_db),
    map_id: str = Query(..., description="Map name, e.g. Ascent"),
    round_number: int = Query(..., ge=1, le=60),
    match_id: Optional[int] = Query(
        None,
        description="Scope the round to this match's game (match focus); "
        "without it the latest match on the map answers",
    ),
):
    stmt = (
        select(Round, Game)
        .join(Game, Round.game_id == Game.game_id)
        .join(Map, Game.map_id == Map.map_id)
        .where(Map.map_id.ilike(map_id), Round.round_number == round_number)
    )
    if match_id is not None:
        stmt = stmt.where(Game.match_id == match_id)
    stmt = stmt.order_by(Game.match_id.desc()).limit(1)
    row = (await db.execute(stmt)).first()
    if row is None:
        raise HTTPException(status_code=404, detail="Round not found")
    rnd, game = row

    roster_rows = (
        await db.execute(
            select(Roster, Player.name)
            .join(Player, Roster.player_id == Player.player_id)
            .where(Roster.game_id == game.game_id)
        )
    ).all()
    players = [
        TimelinePlayerOut(
            player_id=roster.player_id,
            name=name,
            agent_id=roster.character_id,
            team_id=roster.team_id,
            side=roster.side,
        )
        for roster, name in roster_rows
    ]
    player_ids = [p.player_id for p in players]

    try:
        rounds = _rounds_for(game.match_id, game.game_id, player_ids)
    except FileNotFoundError:
        raise HTTPException(
            status_code=404,
            detail=f"Event file for match {game.match_id} not found",
        )

    rec = rounds.get(round_number)
    if rec is None:
        raise HTTPException(
            status_code=404, detail="No telemetry for this round"
        )

    return TimelineOut(
        map_id=map_id,
        round_number=round_number,
        game_id=game.game_id,
        match_id=game.match_id,
        duration_s=rec["duration"],
        players=players,
        frames=[
            TimelineFrameOut(t=f["t"], p=f["p"], v=f.get("v"))
            for f in rec["frames"]
        ],
        events=[TimelineEventOut(**e) for e in rec["events"]],
        winner_team_id=rec["winner"],
        bomb_planted=rec["planted"],
    )
