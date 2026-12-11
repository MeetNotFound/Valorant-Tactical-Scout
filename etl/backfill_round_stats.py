"""
Backfill: raw GRID .zst event feeds -> round_stats + player_game_stats

The ingested `rounds` table only knows side / winner / bomb_planted. The
analyzers added in the feature batch need more, and all of it is in the raw
feed but was never persisted:

  round_stats        how the round ended (winType), first blood (opening
                     duel), planter/defuser, and each side's post-buy
                     economy (money / loadout / netWorth).
  player_game_stats  final per-player stat line per game (k/d/a, headshots,
                     damage) - the last seriesState snapshot wins.

Match scores are NOT backfilled here: they are derivable from `games`
(every game has a winner_team_id that matches matches.team1/team2), so the
matches endpoints compute them in SQL.

Usage (inside the backend container, same as ingest_grid.py):
    docker exec valorant_backend python /etl/backfill_round_stats.py
    docker exec valorant_backend python /etl/backfill_round_stats.py --match-id 2748743
    docker exec valorant_backend python /etl/backfill_round_stats.py --workers 8

Idempotent: inserts use ON CONFLICT DO NOTHING, safe to re-run.
"""

import argparse
import asyncio
import io
import json
import logging
import os
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import zstandard
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert

# Add backend to path so we can import app modules (same layout rules as
# ingest_grid.py: repo layout etl/ next to backend/, or /etl next to /app).
_HERE = Path(__file__).resolve().parent
for _cand in (_HERE.parent / "backend", Path("/app"), Path("/backend")):
    if (_cand / "app" / "__init__.py").exists() and str(_cand) not in sys.path:
        sys.path.insert(0, str(_cand))
        break

from app.db.session import AsyncSessionLocal, engine  # noqa: E402
from app.db.base import Base  # noqa: E402
from app.models.sql_models import Game, PlayerGameStat, Round, RoundStat  # noqa: E402

logging.basicConfig(
    level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s"
)
logger = logging.getLogger("backfill_round_stats")


def _default_data_dir() -> Path:
    try:
        return Path(__file__).resolve().parents[2] / "stl-hackathon-2026-grid-starter-main"
    except IndexError:
        return Path("/data/grid")


DATA_DIR = (
    Path(os.environ["DATA_DIR"])
    if os.environ.get("DATA_DIR")
    else _default_data_dir()
)
if not (DATA_DIR / "val").exists():
    for _alt in (Path(__file__).resolve().parents[1] / "stl-hackathon-2026-grid-starter-main", Path("/data/grid")):
        if (_alt / "val").exists():
            DATA_DIR = _alt
            break
VAL_EVENTS_DIR = DATA_DIR / "val"


def _int(v: Any) -> Optional[int]:
    """Coerce GRID numerics (int/float/bool/str) to int; dicts are summed
    (multikills occasionally arrives as a per-type map); anything else -> None."""
    if v is None:
        return None
    if isinstance(v, bool):
        return int(v)
    if isinstance(v, (int, float)):
        return int(v)
    if isinstance(v, str):
        try:
            return int(float(v))
        except ValueError:
            return None
    if isinstance(v, dict):
        total = 0
        for x in v.values():
            if isinstance(x, (int, float)) and not isinstance(x, bool):
                total += int(x)
        return total
    return None


def extract_file(path_str: str) -> Tuple[List[dict], List[dict]]:
    """Parse one events_<id>_grid.jsonl.zst into (round_rows, player_rows).

    Pure function (no DB) so it can run in a process pool.
    """
    path = Path(path_str)
    name = path.name
    # events_2748743_grid.jsonl.zst -> "2748743"
    series_id = name[len("events_"):].replace("_grid.jsonl.zst", "")
    try:
        match_id = int(series_id)
    except ValueError:
        logger.warning("Skipping non-numeric series id: %s", name)
        return [], []

    round_rows: List[dict] = []
    # (game_id, player_id) -> row; last snapshot of the file wins
    player_rows: Dict[Tuple[str, str], dict] = {}
    # rounds where a player notched 2+ kills -> career "multikills" stat
    multi_rounds: Dict[Tuple[str, str], int] = {}
    # per-round kill tally for the current round (killer -> kills)
    round_kills: Dict[str, int] = {}
    cur_round: Optional[dict] = None
    dctx = zstandard.ZstdDecompressor()

    def finalize_round(win_type: Optional[str], winner: Optional[str]) -> None:
        nonlocal cur_round
        r = cur_round
        if r is None:
            return
        # bank multi-kill rounds (2+ kills in one round) per player
        for pid, k in round_kills.items():
            if k >= 2 and r.get("game_id"):
                key = (r["game_id"], pid)
                multi_rounds[key] = multi_rounds.get(key, 0) + 1
        round_kills.clear()
        att_e = r.get("att_econ") or {}
        def_e = r.get("def_econ") or {}
        attacker_won = None
        if winner is not None and r.get("attacker_team_id") is not None:
            attacker_won = str(winner) == str(r["attacker_team_id"])
        round_rows.append(
            {
                "round_id": r["round_id"],
                "game_id": r["game_id"],
                "match_id": match_id,
                "round_number": r["round_number"],
                "win_type": win_type,
                "winner_team_id": winner,
                "first_blood_killer_id": r.get("fb_killer"),
                "first_blood_killer_team_id": r.get("fb_killer_team"),
                "first_blood_victim_id": r.get("fb_victim"),
                "first_blood_victim_team_id": r.get("fb_victim_team"),
                "first_blood_weapon": r.get("fb_weapon"),
                "planter_team_id": r.get("planter_team"),
                "planter_player_id": r.get("planter_player"),
                "defuser_player_id": r.get("defuser"),
                "attacker_team_id": r.get("attacker_team_id"),
                "defender_team_id": r.get("defender_team_id"),
                "attacker_money": _int(att_e.get("money")),
                "attacker_loadout": _int(att_e.get("loadout")),
                "attacker_networth": _int(att_e.get("networth")),
                "defender_money": _int(def_e.get("money")),
                "defender_loadout": _int(def_e.get("loadout")),
                "defender_networth": _int(def_e.get("networth")),
                "attacker_won": attacker_won,
            }
        )
        cur_round = None

    try:
        with path.open("rb") as f, dctx.stream_reader(f) as r:
            for line in io.TextIOWrapper(r, encoding="utf-8"):
                try:
                    envelope = json.loads(line)
                except (json.JSONDecodeError, UnicodeDecodeError):
                    continue
                events = envelope.get("events") or []
                for event in events:
                    etype = event.get("type") or ""
                    ss = event.get("seriesState") or {}
                    games = ss.get("games") or []
                    # GRID keeps the live game last (same rule ingest_grid uses)
                    game_id = games[-1].get("id") if games else None

                    # --- player stat snapshot (current game only) ----------
                    # Earlier games are finished by the time they slide out of
                    # last position, so their stats were already captured.
                    if game_id and games:
                        for tm in games[-1].get("teams") or []:
                            team_id = tm.get("id")
                            for pl in tm.get("players") or []:
                                pid = pl.get("id")
                                if not pid:
                                    continue
                                player_rows[(game_id, str(pid))] = {
                                    "game_id": game_id,
                                    "player_id": str(pid),
                                    "match_id": match_id,
                                    "team_id": str(team_id) if team_id is not None else None,
                                    "kills": _int(pl.get("kills")) or 0,
                                    "deaths": _int(pl.get("deaths")) or 0,
                                    "assists": _int(pl.get("killAssistsReceived")) or 0,
                                    "headshots": _int(pl.get("headshots")) or 0,
                                    "damage_dealt": _int(pl.get("damageDealt")) or 0,
                                    "damage_taken": _int(pl.get("damageTaken")) or 0,
                                }

                    # --- round lifecycle -----------------------------------
                    if etype == "round-started-freezetime":
                        # a round that never saw team-won-round still gets a row
                        finalize_round(None, None)
                        actor_state = (event.get("actor") or {}).get("state") or {}
                        round_num = actor_state.get("sequenceNumber")
                        if not (game_id and round_num):
                            cur_round = None
                            continue
                        attacker = defender = None
                        for tm in actor_state.get("teams") or []:
                            if tm.get("side") == "attacker":
                                attacker = str(tm.get("id"))
                            elif tm.get("side") == "defender":
                                defender = str(tm.get("id"))
                        cur_round = {
                            "round_id": f"{series_id}_{game_id}_{int(round_num)}",
                            "game_id": game_id,
                            "round_number": int(round_num),
                            "attacker_team_id": attacker,
                            "defender_team_id": defender,
                            "fb_killer": None,
                            "fb_killer_team": None,
                            "fb_victim": None,
                            "fb_victim_team": None,
                            "fb_weapon": None,
                            "planter_team": None,
                            "planter_player": None,
                            "defuser": None,
                            "att_econ": None,
                            "def_econ": None,
                        }
                        continue

                    if cur_round is None:
                        continue

                    if etype == "round-ended-freezetime":
                        # buy phase is over: team money/loadout here is the buy
                        if games:
                            for tm in games[-1].get("teams") or []:
                                tid = str(tm.get("id"))
                                econ = {
                                    "money": tm.get("money"),
                                    "loadout": tm.get("loadoutValue"),
                                    "networth": tm.get("netWorth"),
                                }
                                if tid == cur_round.get("attacker_team_id"):
                                    cur_round["att_econ"] = econ
                                elif tid == cur_round.get("defender_team_id"):
                                    cur_round["def_econ"] = econ
                        continue

                    if etype == "player-killed-player":
                        actor = event.get("actor") or {}
                        astate = actor.get("state") or {}
                        killer_pid = str(actor.get("id") or astate.get("id") or "")
                        if killer_pid:
                            round_kills[killer_pid] = round_kills.get(killer_pid, 0) + 1
                        if cur_round["fb_killer"] is not None:
                            continue
                        target = event.get("target") or {}
                        tstate = target.get("state") or {}
                        # first opponent kill of the round = opening duel;
                        # the killer's round weaponKills has exactly one entry
                        # (teamkills are counted separately as weaponTeamkills)
                        weapon = None
                        rw = (astate.get("round") or {}).get("weaponKills") or {}
                        if isinstance(rw, dict) and rw:
                            weapon = next(iter(rw.keys())) if len(rw) == 1 else max(
                                rw, key=lambda k: _int(rw.get(k)) or 0
                            )
                        cur_round["fb_killer"] = str(actor.get("id") or astate.get("id") or "")
                        cur_round["fb_killer_team"] = str(astate.get("teamId") or "") or None
                        cur_round["fb_victim"] = str(target.get("id") or tstate.get("id") or "")
                        cur_round["fb_victim_team"] = str(tstate.get("teamId") or "") or None
                        cur_round["fb_weapon"] = weapon
                        continue

                    if etype == "player-completed-plantBomb" and cur_round["planter_team"] is None:
                        actor = event.get("actor") or {}
                        astate = actor.get("state") or {}
                        cur_round["planter_team"] = str(astate.get("teamId") or "") or None
                        cur_round["planter_player"] = str(actor.get("id") or astate.get("id") or "") or None
                        continue

                    if etype == "player-completed-defuseBomb" and cur_round["defuser"] is None:
                        actor = event.get("actor") or {}
                        astate = actor.get("state") or {}
                        cur_round["defuser"] = str(actor.get("id") or astate.get("id") or "") or None
                        continue

                    if etype in ("team-won-round", "game-ended-round"):
                        winner = None
                        win_type = None
                        if etype == "team-won-round":
                            winner = (event.get("actor") or {}).get("id")
                            tstate = (event.get("target") or {}).get("state") or {}
                            for tm in tstate.get("teams") or []:
                                if tm.get("won"):
                                    win_type = tm.get("winType")
                                    if winner is None:
                                        winner = tm.get("id")
                                    break
                        finalize_round(
                            win_type, str(winner) if winner is not None else None
                        )
                        continue

        # file ended mid-round: keep what we observed
        finalize_round(None, None)
    except Exception as exc:  # corrupt/truncated file - don't kill the pool
        logger.error("Failed to parse %s: %s", name, exc)
        finalize_round(None, None)

    # GRID ships `multikills` as an empty list, so derive it: rounds with 2+
    # kills by that player in that game.
    for key, n in multi_rounds.items():
        row = player_rows.get(key)
        if row is not None:
            row["multikills"] = n
    for row in player_rows.values():
        row.setdefault("multikills", 0)

    # de-dup (a resumed round can appear twice) - last observation wins
    dedup: Dict[str, dict] = {}
    for row in round_rows:
        dedup[row["round_id"]] = row
    return list(dedup.values()), list(player_rows.values())


async def _load_existing() -> Tuple[set, set]:
    async with AsyncSessionLocal() as db:
        game_ids = set((await db.execute(select(Game.game_id))).scalars().all())
        round_ids = set((await db.execute(select(Round.round_id))).scalars().all())
    return game_ids, round_ids


async def _insert(model, rows: List[dict], conflict_cols: List[str], label: str) -> None:
    if not rows:
        return
    # asyncpg caps a statement at 32767 bind parameters - size the chunk by
    # column count (round_stats is 23 cols -> ~1300 rows max, keep margin).
    n_cols = len(model.__table__.columns)
    chunk_rows = max(1, min(2000, 24000 // max(n_cols, 1)))
    async with AsyncSessionLocal() as db:
        for i in range(0, len(rows), chunk_rows):
            chunk = rows[i : i + chunk_rows]
            stmt = (
                pg_insert(model)
                .values(chunk)
                .on_conflict_do_nothing(index_elements=conflict_cols)
            )
            await db.execute(stmt)
        await db.commit()
    logger.info("Inserted %d %s rows", len(rows), label)


async def run(match_id: Optional[int], workers: int) -> None:
    # make sure the new tables exist even if the backend hasn't restarted
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    files = sorted(VAL_EVENTS_DIR.glob("events_*_grid.jsonl.zst"))
    if match_id is not None:
        files = [p for p in files if p.name == f"events_{match_id}_grid.jsonl.zst"]
    if not files:
        logger.error("No event files found in %s", VAL_EVENTS_DIR)
        return
    logger.info("Backfilling from %d event files with %d workers", len(files), workers)

    game_ids, round_ids = await _load_existing()
    logger.info("DB has %d games, %d rounds", len(game_ids), len(round_ids))

    all_rounds: Dict[str, dict] = {}
    all_players: Dict[Tuple[str, str], dict] = {}
    t0 = time.time()
    done = 0

    loop = asyncio.get_running_loop()
    with ProcessPoolExecutor(max_workers=workers) as pool:
        async def _one(path: Path):
            return path, await loop.run_in_executor(pool, extract_file, str(path))

        coros = [_one(p) for p in files]
        for fut in asyncio.as_completed(coros):
            try:
                path, (round_rows, player_rows) = await fut
            except Exception as exc:
                logger.error("Worker failed: %s", exc)
                continue
            for row in round_rows:
                # games FK is enforced - drop rows for games never ingested
                if row["game_id"] in game_ids:
                    all_rounds[row["round_id"]] = row
            for row in player_rows:
                if row["game_id"] in game_ids:
                    all_players[(row["game_id"], row["player_id"])] = row
            done += 1
            if done % 50 == 0:
                logger.info(
                    "parsed %d/%d files (%.0fs, %d rounds, %d player rows)",
                    done, len(files), time.time() - t0, len(all_rounds), len(all_players),
                )

    logger.info(
        "Parsed all %d files in %.1fs: %d unique rounds, %d player rows",
        len(files), time.time() - t0, len(all_rounds), len(all_players),
    )

    # rounds never created by the ETL would fail the join anyway - skip them
    orphan_rounds = [r for r in all_rounds.values() if r["round_id"] not in round_ids]
    if orphan_rounds:
        logger.info("Skipping %d rounds absent from `rounds`", len(orphan_rounds))
    round_rows = [r for r in all_rounds.values() if r["round_id"] in round_ids]

    await _insert(RoundStat, round_rows, ["round_id"], "round_stats")
    await _insert(
        PlayerGameStat,
        list(all_players.values()),
        ["game_id", "player_id"],
        "player_game_stats",
    )

    async with AsyncSessionLocal() as db:
        n_rs = (await db.execute(select(RoundStat.round_id).limit(500000))).scalars()
        n_rs = len(list(n_rs))
        from sqlalchemy import func

        n_pg = await db.scalar(select(func.count()).select_from(PlayerGameStat))
    logger.info("round_stats now has %d rows, player_game_stats %d", n_rs, n_pg)
    logger.info("Backfill complete")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--match-id", type=int, default=None)
    parser.add_argument("--workers", type=int, default=min(8, os.cpu_count() or 4))
    args = parser.parse_args()
    asyncio.run(run(args.match_id, args.workers))


if __name__ == "__main__":
    main()
