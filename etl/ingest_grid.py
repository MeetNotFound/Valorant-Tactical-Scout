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
import sys
from pathlib import Path
from typing import Dict, List, Optional, Any

import zstandard
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select

# Add backend to path so we can import app modules
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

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

DATA_DIR = Path(__file__).resolve().parents[1] / "stl-hackathon-2026-grid-starter"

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
            db.add(Map(map_id=m_id, name=m_id, glb_path=f"models/maps/{m_id}.glb"))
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
                        glb_idle_path=f"models/agents/{agent_id}/{agent_id}_Idle.glb",
                        glb_walk_path=f"models/agents/{agent_id}/{agent_id}_Walk_Forward.glb",
                        glb_aim_path=f"models/agents/{agent_id}/{agent_id}_Aim_Operator.glb",
                        glb_cast_path=f"models/agents/{agent_id}/{agent_id}_Cast_TrapWire.glb",
                    )
                )
    await db.commit()
    logger.info(f"Seeded agents from characters.csv")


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

    # Upsert match
    existing = await db.execute(select(Match).where(Match.match_id == match_id))
    if not existing.scalar_one_or_none():
        db.add(
            Match(
                match_id=match_id,
                tournament=series_row.get("event") if series_row else None,
                stage=series_row.get("stage") if series_row else None,
                scheduled_start=series_row.get("scheduled_start") if series_row else None,
                team1_name=series_row.get("teams").split(" vs ")[0] if series_row and " vs " in series_row.get("teams", "") else None,
                team2_name=series_row.get("teams").split(" vs ")[1] if series_row and " vs " in series_row.get("teams", "") else None,
                total_rounds=0,
            )
        )
        await db.commit()

    # First pass: collect games and rosters from meta/games.csv and meta/rosters.csv
    games_csv = load_csv(META_DIR / "games.csv")
    rosters_csv = load_csv(META_DIR / "rosters.csv")

    match_games = [g for g in games_csv if g.get("title") == "val" and g.get("series_id") == series_id]
    match_rosters = [r for r in rosters_csv if r.get("series_id") == series_id]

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
                    started_at=g.get("started_at"),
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
                    character_id=r.get("character_id"),
                    character_name=r.get("character_name"),
                )
            )
    await db.commit()

    # Second pass: stream events
    round_cache: Dict[str, Any] = {}
    ability_supplement: Dict[str, dict] = {}

    # Load ability supplement if available
    if supplement_file.exists():
        for envelope in read_jsonl_zst(supplement_file):
            grid_event_id = envelope.get("grid_event_id")
            if grid_event_id:
                ability_supplement[grid_event_id] = envelope

    # Stream main events
    for envelope in read_jsonl_zst(events_file):
        occurred_at = envelope.get("occurredAt")
        events = envelope.get("events", [])

        for event in events:
            event_type = event.get("type", "")

            # team-won-round creates a round record
            if event_type == "team-won-round":
                series_state = event.get("seriesState", {})
                games_list = series_state.get("games", [])
                if games_list:
                    current_game = games_list[-1]  # latest game state
                    segments = current_game.get("segments", [])
                    if segments:
                        latest_segment = segments[-1]
                        round_num = latest_segment.get("round")
                        game_id = current_game.get("game_id")

                        # Create round ID
                        round_id = f"{series_id}_{game_id}_{round_num}"

                        if round_id not in round_cache:
                            round_cache[round_id] = {
                                "round_id": round_id,
                                "game_id": game_id,
                                "round_number": round_num,
                                "side": None,
                                "winner_team_id": None,
                                "bomb_planted": False,
                                "round_time_seconds": None,
                            }

                            db.add(
                                Round(
                                    round_id=round_id,
                                    game_id=game_id,
                                    round_number=round_num,
                                )
                            )
                            await db.commit()

            # player-used-ability -> utility placement
            elif event_type == "player-used-ability":
                actor = event.get("actor", {})
                actor_state = actor.get("state", {})
                player_id = actor_state.get("player_id") or actor.get("id")
                character_id = actor_state.get("character_id")

                series_state = event.get("seriesState", {})
                games_list = series_state.get("games", [])
                if not games_list:
                    continue
                current_game = games_list[-1]
                game_id = current_game.get("game_id")
                segments = current_game.get("segments", [])
                if not segments:
                    continue
                latest_segment = segments[-1]
                round_num = latest_segment.get("round")
                round_id = f"{series_id}_{game_id}_{round_num}"

                # Get cast position from supplement
                grid_event_id = event.get("id")
                supplement = ability_supplement.get(grid_event_id, {})
                interpolated = supplement.get("interpolated", {})
                position = interpolated.get("position", {})
                view = interpolated.get("view", {})

                cast_x = position.get("x", 0)
                cast_y = position.get("y", 0)
                cast_z = position.get("z", 0)
                aim_x = view.get("x", 0)
                aim_y = view.get("y", 0)
                aim_z = view.get("z", 0)

                ability_name = supplement.get("ability", "unknown")
                ability_category = "placeable"  # default; could be enhanced

                # PostGIS point - use WKT for compatibility
                from geoalchemy2 import WKTElement
                point_wkt = f"SRID=4326;POINT({cast_x} {cast_y})"

                existing = await db.execute(
                    select(UtilityPlacement).where(
                        UtilityPlacement.round_id == round_id,
                        UtilityPlacement.player_id == player_id,
                        UtilityPlacement.ability_name == ability_name,
                    )
                )
                if not existing.scalar_one_or_none():
                    db.add(
                        UtilityPlacement(
                            round_id=round_id,
                            player_id=player_id,
                            agent_id=character_id,
                            ability_name=ability_name,
                            ability_category=ability_category,
                            cast_x=float(cast_x) if cast_x else 0.0,
                            cast_y=float(cast_y) if cast_y else 0.0,
                            cast_z=float(cast_z) if cast_z else 0.0,
                            aim_x=float(aim_x) if aim_x else None,
                            aim_y=float(aim_y) if aim_y else None,
                            aim_z=float(aim_z) if aim_z else None,
                            cast_time=occurred_at,
                            position=WKTElement(point_wkt),
                        )
                    )

        # Commit periodically to avoid huge transactions
        await db.commit()

    logger.info(f"Completed ingestion for series {series_id}")


async def ingest_all():
    """Ingest all VALORANT matches in the data repo."""
    series_csv = load_csv(VAL_EVENTS_DIR / "series.csv")
    series_ids = [row["series_id"] for row in series_csv if row.get("title") == "val"]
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


def main():
    parser = argparse.ArgumentParser(description="GRID ETL Pipeline")
    parser.add_argument("--match-id", type=str, help="Single series ID to ingest")
    parser.add_argument("--all", action="store_true", help="Ingest all matches")
    args = parser.parse_args()

    asyncio.run(init_db())

    if args.all:
        asyncio.run(ingest_all())
    elif args.match_id:
        asyncio.run(ingest_single(args.match_id))
    else:
        parser.print_help()


if __name__ == "__main__":
    main()