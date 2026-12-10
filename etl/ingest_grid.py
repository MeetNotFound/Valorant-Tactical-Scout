"""
ETL Pipeline: GRID .zst event feeds -> PostgreSQL

Reads Cloud9's Sky's The Limit 2026 GRID data repo (cloned alongside this project)
and normalizes VALORANT telemetry into the relational database.

Usage:
    python etl/ingest_grid.py --match-id 2748743
    python etl/ingest_grid.py --all
"""

import argparse
import asyncio
import csv
import json
import logging
import os
import sys
from datetime import datetime
from pathlib import Path
from typing import Dict, List, Optional, Any

import zstandard
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func, update

# Add backend to path so we can import app modules.
# Works both in the repo layout (etl/ next to backend/) and in the container
# (/etl mounted next to /app).
_HERE = Path(__file__).resolve().parent
for _cand in (_HERE.parent / "backend", Path("/app"), Path("/backend")):
    if (_cand / "app" / "__init__.py").exists() and str(_cand) not in sys.path:
        sys.path.insert(0, str(_cand))
        break

from app.db.session import AsyncSessionLocal, engine
from app.db.base import Base
from app.models.sql_models import (
    Map,
    Agent,
    Match,
    Game,
    Player,
    Roster,
    Round,
    UtilityPlacement,
    OperatorTendency,
)

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("etl")

def _default_data_dir() -> Path:
    """Repo-layout default, computed defensively.

    /etl/ingest_grid.py only has two parents inside the container, so
    parents[2] would raise IndexError before DATA_DIR is ever consulted.
    """
    try:
        return Path(__file__).resolve().parents[2] / "stl-hackathon-2026-grid-starter-main"
    except IndexError:
        return Path("/data/grid")


DATA_DIR = Path(os.environ["DATA_DIR"]) if os.environ.get("DATA_DIR") else _default_data_dir()

if not (DATA_DIR / "val").exists():
    # Container fallback: data may be mounted one level up from /etl
    try:
        _siblings = [Path(__file__).resolve().parents[1] / "stl-hackathon-2026-grid-starter-main"]
    except IndexError:
        _siblings = []
    for _alt in (*_siblings, Path("/data/grid")):
        if (_alt / "val").exists():
            DATA_DIR = _alt
            break

if not (DATA_DIR / "val").exists():
    raise SystemExit(
        f"GRID data directory not found: {DATA_DIR}\n"
        "Set the DATA_DIR environment variable to the cloned "
        "'stl-hackathon-2026-grid-starter-main' folder."
    )

logger = logging.getLogger("etl")
logger.info("GRID data dir: %s", DATA_DIR)

VAL_EVENTS_DIR = DATA_DIR / "val"
VAL_SUPPLEMENT_DIR = DATA_DIR / "val-ability-supplements"
META_DIR = DATA_DIR / "meta"


def read_jsonl_zst(path: Path):
    """Stream a .zst compressed JSON Lines file, yielding parsed JSON objects."""
    dctx = zstandard.ZstdDecompressor()
    with open(path, "rb") as f:
        with dctx.stream_reader(f) as reader:
            text_stream = reader.read().decode("utf-8")
            for line in text_stream.splitlines():
                line = line.strip()
                if line:
                    yield json.loads(line)


def load_csv(path: Path) -> List[dict]:
    with open(path, newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def parse_ts(value: Optional[str]) -> Optional[datetime]:
    """Parse an ISO-8601 timestamp (GRID emits trailing 'Z')."""
    if not value:
        return None
    if isinstance(value, datetime):
        return value
    try:
        return datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except (TypeError, ValueError):
        return None


_AGENT_FOLDER_OVERRIDES = {"kay/o": "KAYO", "kayo": "KAYO"}


def _cap(agent_id: str) -> str:
    """GRID character ids are lowercase ('jett', 'kay/o'); model folders are
    title-case ('Jett', 'KAYO')."""
    key = (agent_id or "").strip()
    if not key:
        return key
    override = _AGENT_FOLDER_OVERRIDES.get(key.lower())
    if override:
        return override
    return key[0].upper() + key[1:]


async def upsert_map_bounds(db: AsyncSession, map_id: str, bb: List[float]) -> None:
    """Union the given [minx, miny, maxx, maxy] into maps.bounds_min/max."""
    from geoalchemy2 import WKTElement

    row = (
        await db.execute(select(Map).where(Map.map_id == map_id))
    ).scalar_one_or_none()
    if row is None:
        return

    minx, miny, maxx, maxy = bb
    existing = (
        await db.execute(
            select(
                func.ST_AsText(Map.bounds_min),
                func.ST_AsText(Map.bounds_max),
            ).where(Map.map_id == map_id)
        )
    ).one()

    def _parse(wkt):
        if not wkt or "POINT" not in wkt:
            return None
        try:
            x, y = wkt[wkt.index("(") + 1 : wkt.index(")")].split()
            return float(x), float(y)
        except (ValueError, IndexError):
            return None

    old_min = _parse(existing[0])
    old_max = _parse(existing[1])
    if old_min and old_max:
        minx = min(minx, old_min[0])
        miny = min(miny, old_min[1])
        maxx = max(maxx, old_max[0])
        maxy = max(maxy, old_max[1])

    row.bounds_min = WKTElement(f"POINT({minx} {miny})", srid=4326)
    row.bounds_max = WKTElement(f"POINT({maxx} {maxy})", srid=4326)


def categorise_ability(name: str) -> str:
    """Coarse ability classification (the GRID feed does not carry one)."""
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


async def init_db():
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)


async def seed_metadata(db: AsyncSession):
    """Load meta CSVs into lookup tables."""
    logger.info("Seeding metadata from CSVs...")

    # Maps
    games_csv = load_csv(META_DIR / "games.csv")
    map_ids = set()
    for row in games_csv:
        if row.get("title") == "val" and row.get("map"):
            map_ids.add(row["map"])

    for m_id in sorted(map_ids):
        existing = await db.execute(select(Map).where(Map.map_id == m_id))
        if not existing.scalar_one_or_none():
            db.add(Map(map_id=m_id, name=m_id, glb_path=f"/models/Maps/{m_id[0].upper() + m_id[1:]}.glb"))
    await db.commit()
    logger.info(f"Seeded {len(map_ids)} maps")

    # Agents
    chars_csv = load_csv(META_DIR / "characters.csv")
    for row in chars_csv:
        if row.get("title") == "val":
            agent_id = row["character_id"]
            existing = await db.execute(select(Agent).where(Agent.agent_id == agent_id))
            if not existing.scalar_one_or_none():
                db.add(
                    Agent(
                        agent_id=agent_id,
                        name=row.get("name", agent_id),
                        class_type=None,
                        glb_idle_path=f"/models/Agents/{_cap(agent_id)}/{_cap(agent_id)}_Idle.glb",
                        glb_walk_path=f"/models/Agents/{_cap(agent_id)}/{_cap(agent_id)}_Walk_Forward.glb",
                        glb_aim_path=f"/models/Agents/{_cap(agent_id)}/{_cap(agent_id)}_Aim_Operator.glb",
                        glb_cast_path=f"/models/Agents/{_cap(agent_id)}/{_cap(agent_id)}_Cast_TrapWire.glb",
                    )
                )
    await db.commit()
    logger.info(f"Seeded agents from characters.csv")


# game_id -> games.csv row (VAL rows only). Telemetry references game_ids that
# are absent from games.csv; those have no map/team metadata, so every FK that
# hangs off the games table (rounds, rosters) must skip them instead of
# aborting the whole series.
GAME_INFO: Dict[str, dict] = {}
for _row in load_csv(META_DIR / "games.csv"):
    if _row.get("title") == "val" and _row.get("game_id"):
        GAME_INFO[_row["game_id"]] = _row


async def ingest_match(db: AsyncSession, series_id: str):
    """Ingest a single GRID match series into the database."""
    events_file = VAL_EVENTS_DIR / f"events_{series_id}_grid.jsonl.zst"
    supplement_file = VAL_SUPPLEMENT_DIR / f"{series_id}.jsonl.zst"

    if not events_file.exists():
        logger.warning(f"Events file not found: {events_file}")
        return

    logger.info(f"Ingesting series {series_id}...")

    # Load series.csv row for metadata
    series_csv = load_csv(VAL_EVENTS_DIR / "series.csv")
    series_row = None
    for row in series_csv:
        if row["series_id"] == series_id:
            series_row = row
            break

    match_id = int(series_id)

    # First pass: collect games and rosters from meta/games.csv and meta/rosters.csv
    games_csv = load_csv(META_DIR / "games.csv")
    rosters_csv = load_csv(META_DIR / "rosters.csv")

    match_games = [g for g in games_csv if g.get("title") == "val" and g.get("series_id") == series_id]
    match_rosters = [r for r in rosters_csv if r.get("series_id") == series_id]

    # Upsert match. Team ids come from games.csv - the anti-strat rules
    # engine compares Round.winner_team_id against them to score wins.
    existing = await db.execute(select(Match).where(Match.match_id == match_id))
    match_row = existing.scalar_one_or_none()
    if match_row is None:
        t1 = match_games[0] if match_games else {}
        db.add(
            Match(
                match_id=match_id,
                tournament=series_row.get("event") if series_row else None,
                stage=series_row.get("stage") if series_row else None,
                scheduled_start=parse_ts(series_row.get("scheduled_start")) if series_row else None,
                team1_id=t1.get("team1_id"),
                team2_id=t1.get("team2_id"),
                team1_name=series_row.get("teams").split(" vs ")[0] if series_row and " vs " in series_row.get("teams", "") else None,
                team2_name=series_row.get("teams").split(" vs ")[1] if series_row and " vs " in series_row.get("teams", "") else None,
                total_rounds=0,
            )
        )
        await db.commit()
    elif match_games and not match_row.team1_id:
        # backfill matches written by older runs (NULL team ids made every
        # anti-strat win rate read 0%)
        await db.execute(
            update(Match)
            .where(Match.match_id == match_id, Match.team1_id.is_(None))
            .values(
                team1_id=match_games[0].get("team1_id"),
                team2_id=match_games[0].get("team2_id"),
            )
        )
        await db.commit()

    # Insert games
    for g in match_games:
        game_id = g["game_id"]
        existing = await db.execute(select(Game).where(Game.game_id == game_id))
        if not existing.scalar_one_or_none():
            db.add(
                Game(
                    game_id=game_id,
                    match_id=match_id,
                    map_id=g.get("map", "Ascent"),
                    game_number=int(g.get("game_number", 1)) if g.get("game_number") else 1,
                    patch=g.get("patch"),
                    started_at=parse_ts(g.get("started_at")),
                    finished=True,
                    winner_team_id=g.get("winner_team_id"),
                )
            )
    await db.commit()

    # Insert players and rosters
    players_csv = load_csv(META_DIR / "players.csv")
    player_ids_in_match = set(r["player_id"] for r in match_rosters)
    players_in_match = [p for p in players_csv if p.get("player_id") in player_ids_in_match]

    for p in players_in_match:
        existing = await db.execute(select(Player).where(Player.player_id == p["player_id"]))
        if not existing.scalar_one_or_none():
            db.add(
                Player(
                    player_id=p["player_id"],
                    name=p.get("name"),
                    latest_team_id=p.get("latest_team_id"),
                    latest_team_name=p.get("latest_team_name"),
                )
            )
    await db.commit()

    for r in match_rosters:
        existing = await db.execute(
            select(Roster).where(
                Roster.game_id == r["game_id"],
                Roster.player_id == r["player_id"],
            )
        )
        if not existing.scalar_one_or_none():
            db.add(
                Roster(
                    game_id=r["game_id"],
                    player_id=r["player_id"],
                    team_id=r.get("team_id"),
                    side=r.get("side"),
                    # '' would violate rosters_character_id_fkey (empty
                    # string is not a valid agents.agent_id)
                    character_id=r.get("character_id") or None,
                    character_name=r.get("character_name"),
                )
            )
    await db.commit()

    # Second pass: stream events
    round_cache: Dict[str, Any] = {}
    ability_supplement: Dict[str, dict] = {}
    # (game_id, player_id) -> character_id, resolved from rosters.csv
    roster_lookup: Dict[tuple, Optional[str]] = {
        (r["game_id"], r["player_id"]): (r.get("character_id") or None)
        for r in match_rosters
    }

    # game_id -> map_id, plus per-map GRID coordinate bounds (the frontend
    # needs these to project GRID telemetry onto the map GLB)
    game_to_map = {g["game_id"]: (g.get("map") or "").lower() for g in match_games}
    grid_bounds: Dict[str, List[float]] = {}

    # Load ability supplement if available
    if supplement_file.exists():
        for envelope in read_jsonl_zst(supplement_file):
            grid_event_id = envelope.get("grid_event_id")
            if grid_event_id:
                ability_supplement[grid_event_id] = envelope

    # The event feed only exposes the *current* round implicitly, so we track
    # it as round-started-freezetime events arrive.
    current_round: Dict[str, int] = {}
    placements_added = 0
    rounds_added = 0
    skipped_no_round = 0

    async def ensure_round(
        db: AsyncSession,
        game_id: str,
        round_num: int,
        side: Optional[str] = None,
        winner_team_id: Optional[str] = None,
        bomb_planted: bool = False,
    ) -> Optional[str]:
        """Insert the round row if we have not seen it yet.

        Returns None when the game is not listed in games.csv - the feed
        references game_ids that were never seeded, and inserting rounds for
        them trips rounds_game_id_fkey and aborts the whole series.
        """
        nonlocal rounds_added
        if game_id not in GAME_INFO:
            return None
        round_id = f"{series_id}_{game_id}_{round_num}"
        if round_id in round_cache:
            # backfill winner / side if we learn them later
            rec = round_cache[round_id]
            changed = False
            if winner_team_id and not rec.get("winner_team_id"):
                rec["winner_team_id"] = winner_team_id
                changed = True
            if side and rec.get("side") != side:
                # recompute: rows ingested before this fix were all "attack"
                rec["side"] = side
                changed = True
            if bomb_planted and not rec.get("bomb_planted"):
                rec["bomb_planted"] = True
                changed = True
            if changed:
                existing = await db.execute(select(Round).where(Round.round_id == round_id))
                row = existing.scalar_one_or_none()
                if row:
                    if winner_team_id:
                        row.winner_team_id = winner_team_id
                    if side:
                        row.side = side
                    if bomb_planted:
                        row.bomb_planted = True
            return round_id

        round_cache[round_id] = {
            "round_id": round_id,
            "game_id": game_id,
            "round_number": round_num,
            "side": side,
            "winner_team_id": winner_team_id,
            "bomb_planted": bomb_planted,
        }
        existing = await db.execute(select(Round).where(Round.round_id == round_id))
        row = existing.scalar_one_or_none()
        if row is None:
            db.add(
                Round(
                    round_id=round_id,
                    game_id=game_id,
                    round_number=round_num,
                    side=side,
                    winner_team_id=winner_team_id,
                    bomb_planted=bomb_planted,
                )
            )
            rounds_added += 1
        elif side and row.side != side:
            # correct side for rows written by earlier (buggy) runs
            row.side = side
        return round_id

    def current_game_of(event: dict) -> Optional[str]:
        games = (event.get("seriesState") or {}).get("games") or []
        return games[-1].get("id") if games else None

    # Stream main events
    for envelope in read_jsonl_zst(events_file):
        occurred_at = envelope.get("occurredAt")
        events = envelope.get("events", [])

        for event in events:
            event_type = event.get("type", "")
            game_id = current_game_of(event)

            # --- track GRID bounds for this map (every event carries state) ---
            if game_id and game_id in game_to_map:
                _map_id = game_to_map[game_id]
                _bb = grid_bounds.get(_map_id)
                _games = (event.get("seriesState") or {}).get("games") or []
                if _games:
                    for _t in _games[-1].get("teams") or []:
                        for _p in _t.get("players") or []:
                            _pos = _p.get("position")
                            if not _pos:
                                continue
                            _x = float(_pos.get("x", 0) or 0)
                            _y = float(_pos.get("y", 0) or 0)
                            if _bb is None:
                                _bb = [_x, _y, _x, _y]
                                grid_bounds[_map_id] = _bb
                            else:
                                if _x < _bb[0]:
                                    _bb[0] = _x
                                if _y < _bb[1]:
                                    _bb[1] = _y
                                if _x > _bb[2]:
                                    _bb[2] = _x
                                if _y > _bb[3]:
                                    _bb[3] = _y

            # ---------------------------------------------------------------- #
            # Round lifecycle
            # ---------------------------------------------------------------- #
            if event_type == "round-started-freezetime":
                actor_state = (event.get("actor") or {}).get("state") or {}
                round_num = actor_state.get("sequenceNumber")
                if game_id and round_num:
                    current_round[game_id] = int(round_num)
                    # Team1's side *this round* - sides swap at halftime, so
                    # this must come from the round state, not games.csv.
                    # (The old loop set "attack" whenever ANY team was an
                    # attacker, so every round ended up side="attack".)
                    side = None
                    t1 = (GAME_INFO.get(game_id) or {}).get("team1_id")
                    for t in actor_state.get("teams") or []:
                        if t1 is not None and str(t.get("id")) != str(t1):
                            continue
                        s = t.get("side")
                        side = (
                            "attack"
                            if s == "attacker"
                            else ("defend" if s == "defender" else None)
                        )
                        break
                    await ensure_round(db, game_id, int(round_num), side=side)
                continue

            if event_type in ("team-won-round", "game-ended-round"):
                target_state = (event.get("target") or {}).get("state") or {}
                round_num = target_state.get("sequenceNumber") or current_round.get(game_id)
                if game_id and round_num:
                    winner = None
                    if event_type == "team-won-round":
                        winner = (event.get("actor") or {}).get("id")
                    await ensure_round(
                        db, game_id, int(round_num), winner_team_id=winner
                    )
                continue

            if event_type in (
                "player-completed-plantBomb",
                "game-started-round",
            ):
                # keep the round pointer fresh; mark planted when applicable
                if game_id:
                    round_num = current_round.get(game_id)
                    if round_num:
                        await ensure_round(
                            db,
                            game_id,
                            round_num,
                            bomb_planted=(event_type == "player-completed-plantBomb"),
                        )
                continue

            # ---------------------------------------------------------------- #
            # player-used-ability -> utility placement
            # ---------------------------------------------------------------- #
            if event_type == "player-used-ability":
                grid_event_id = event.get("id")
                supplement = ability_supplement.get(grid_event_id, {})

                # The GRID feed's actor.state has no player_id/character_id;
                # the supplement file is the authoritative source.
                player_id = supplement.get("player_id") or (
                    (event.get("actor") or {}).get("id")
                )
                game_id = supplement.get("game_id") or game_id
                ability_name = (
                    supplement.get("ability")
                    or (event.get("target") or {}).get("id")
                    or "unknown"
                )

                if not game_id or not player_id:
                    continue

                round_num = current_round.get(game_id)
                if not round_num:
                    skipped_no_round += 1
                    continue

                round_id = await ensure_round(db, game_id, int(round_num))
                if round_id is None:
                    continue
                character_id = roster_lookup.get((game_id, player_id))

                # Position: supplement interpolation (x/y/z in cm)
                interpolated = supplement.get("interpolated") or {}
                position = interpolated.get("position") or {}
                view = interpolated.get("view") or {}
                if not position:
                    # fall back to the actor's in-feed position
                    position = (
                        ((event.get("actor") or {}).get("state") or {})
                        .get("game", {})
                        .get("position", {})
                        or {}
                    )

                cast_x = float(position.get("x", 0) or 0)
                cast_y = float(position.get("y", 0) or 0)
                cast_z = float(position.get("z", 0) or 0)
                aim_x = float(view.get("x", 0) or 0)
                aim_y = float(view.get("y", 0) or 0)
                aim_z = float(view.get("z", 0) or 0)

                # Ability category is not in the feed - infer a coarse one.
                ability_category = categorise_ability(ability_name)

                cast_time = parse_ts(occurred_at) or parse_ts(
                    supplement.get("occurred_at")
                )

                # PostGIS point - use WKT for compatibility
                from geoalchemy2 import WKTElement

                # NB: pass srid= explicitly. Embedding "SRID=4326;" in the
                # string makes geoalchemy2 prepend its own (default -1),
                # producing the invalid "SRID=-1;SRID=4326;POINT(...)".
                point_wkt = f"POINT({cast_x} {cast_y})"

                existing = await db.execute(
                    select(UtilityPlacement).where(
                        UtilityPlacement.round_id == round_id,
                        UtilityPlacement.player_id == player_id,
                        UtilityPlacement.ability_name == ability_name,
                        UtilityPlacement.cast_x == cast_x,
                        UtilityPlacement.cast_y == cast_y,
                    )
                )
                if existing.scalar_one_or_none():
                    continue

                if character_id is None:
                    # agent_id is NOT NULL + FK; skip rather than fail the run
                    logger.debug(
                        "No roster character for player %s in game %s",
                        player_id,
                        game_id,
                    )
                    continue

                db.add(
                    UtilityPlacement(
                        round_id=round_id,
                        player_id=player_id,
                        agent_id=character_id,
                        ability_name=ability_name,
                        ability_category=ability_category,
                        cast_x=cast_x,
                        cast_y=cast_y,
                        cast_z=cast_z,
                        aim_x=aim_x,
                        aim_y=aim_y,
                        aim_z=aim_z,
                        cast_time=cast_time,
                        position=WKTElement(point_wkt, srid=4326),
                    )
                )
                placements_added += 1
                continue

            # ---------------------------------------------------------------- #
            # Operator buys -> operator tendency
            # The feed carries NO purchase/equip events; the only trace of an
            # Operator is a player's freezetime inventory. The snapshot at
            # round-ended-freezetime is taken after buys, so it reflects the
            # loadout the round actually started with.
            # ---------------------------------------------------------------- #
            if event_type == "round-ended-freezetime":
                st = (event.get("actor") or {}).get("state") or {}
                round_num = st.get("sequenceNumber") or current_round.get(game_id)
                games_state = (event.get("seriesState") or {}).get("games") or []
                holders = []
                centroids: Dict[str, tuple] = {}
                if games_state:
                    teams_state = games_state[-1].get("teams") or []
                    # team centroids from this snapshot (all 10 players present)
                    for team in teams_state:
                        xs, ys = [], []
                        for p in team.get("players") or []:
                            pos = p.get("position") or {}
                            if "x" in pos and "y" in pos:
                                xs.append(float(pos["x"]))
                                ys.append(float(pos["y"]))
                        if xs:
                            centroids[str(team.get("id"))] = (
                                sum(xs) / len(xs),
                                sum(ys) / len(ys),
                            )
                        for p in team.get("players") or []:
                            items = (p.get("inventory") or {}).get("items") or []
                            if any(
                                "operator" in str(it.get("name", "")).lower()
                                for it in items
                            ):
                                holders.append((str(team.get("id")), p))
                if game_id and round_num and holders:
                    round_id = await ensure_round(db, game_id, int(round_num))
                    if round_id is None:
                        continue
                    for team_id, p in holders:
                        player_id = str(p.get("id"))
                        character_id = roster_lookup.get((game_id, player_id))
                        if character_id is None:
                            continue
                        pos = p.get("position") or {}
                        px = float(pos.get("x", 0) or 0)
                        py = float(pos.get("y", 0) or 0)

                        # Aggression = how far forward the hold sits between
                        # the two team centroids (0 = own spawn, 1 = enemy
                        # spawn). Map-agnostic and side-aware - raw y thresholds
                        # don't work because GRID y ranges differ per map.
                        own = centroids.get(team_id)
                        opp = next(
                            (v for k, v in centroids.items() if k != team_id),
                            None,
                        )
                        if own and opp:
                            dx = opp[0] - own[0]
                            dy = opp[1] - own[1]
                            denom = dx * dx + dy * dy
                            fwd = (
                                ((px - own[0]) * dx + (py - own[1]) * dy) / denom
                                if denom
                                else 0.0
                            )
                            aggression = max(1, min(5, round(1 + fwd * 4)))
                        else:
                            aggression = 3

                        existing = await db.execute(
                            select(OperatorTendency).where(
                                OperatorTendency.round_id == round_id,
                                OperatorTendency.player_id == player_id,
                            )
                        )
                        if existing.scalar_one_or_none():
                            continue
                        db.add(
                            OperatorTendency(
                                round_id=round_id,
                                player_id=player_id,
                                agent_id=character_id,
                                bought_operator=True,
                                position_x=px,
                                position_y=py,
                                position_z=float(pos.get("z", 0) or 0),
                                # no `view` exists in the feed, so aim stays NULL
                                aim_x=None,
                                aim_y=None,
                                aim_z=None,
                                aggression_level=aggression,
                                round_time_seconds=None,
                                outcome=None,
                            )
                        )
                continue

        # Commit periodically to avoid huge transactions
        await db.commit()

    logger.info(
        "Series %s: %d rounds, %d placements, %d skipped (no round yet), "
        "%d operator rows",
        series_id,
        rounds_added,
        placements_added,
        skipped_no_round,
        await db.scalar(select(func.count()).select_from(OperatorTendency))
        or 0,
    )

    # Persist the GRID coordinate envelope for each map touched by this series
    for _map_id, _bb in grid_bounds.items():
        await upsert_map_bounds(db, _map_id, _bb)
    await db.commit()
    logger.info(
        "GRID bounds: %s",
        {k: [round(v, 1) for v in bb] for k, bb in grid_bounds.items()},
    )

    logger.info(f"Completed ingestion for series {series_id}")


async def ingest_all():
    """Ingest all VALORANT matches in the data repo."""
    series_csv = load_csv(VAL_EVENTS_DIR / "series.csv")
    # series.csv carries event/stage/teams/file columns - there is no `title`
    # column, so filtering on one silently matched zero rows and `--all`
    # ingested nothing. Every row in val/series.csv is a VALORANT series; only
    # skip rows that have no events file to read.
    series_ids = [
        row["series_id"]
        for row in series_csv
        if row.get("series_id") and row.get("file")
    ]
    logger.info(f"Found {len(series_ids)} VALORANT series to ingest")

    async with AsyncSessionLocal() as db:
        await seed_metadata(db)
        for sid in series_ids:
            try:
                await ingest_match(db, sid)
            except Exception as e:
                logger.error(f"Failed to ingest {sid}: {e}")
                await db.rollback()


async def ingest_single(series_id: str):
    async with AsyncSessionLocal() as db:
        await seed_metadata(db)
        await ingest_match(db, series_id)


async def run(args: argparse.Namespace) -> None:
    # One event loop for the whole process: asyncpg binds each pooled
    # connection to the loop that created it, so splitting init_db() and the
    # ingestion across two asyncio.run() calls makes the second one fail with
    # "Future attached to a different loop".
    await init_db()
    if args.all:
        await ingest_all()
    elif args.match_id:
        await ingest_single(args.match_id)


def main():
    parser = argparse.ArgumentParser(description="GRID ETL Pipeline")
    parser.add_argument("--match-id", type=str, help="Single series ID to ingest")
    parser.add_argument("--all", action="store_true", help="Ingest all matches")
    args = parser.parse_args()

    if not args.all and not args.match_id:
        parser.print_help()
        return

    asyncio.run(run(args))


if __name__ == "__main__":
    main()