# Methodology — VALORANT Tactical Scout

**Category 1 (VAL/GC): VALORANT Tactical Scouting, Utility Placement & Operator Profiler**

## Objective

Build an automated tactical scouting tool that helps Cloud9 VALORANT and Game Changers coaches reduce manual VOD review by visualizing opponent utility and weapon tendencies using official GRID esports data.

## Data Source

Official GRID esports telemetry from the [Sky's The Limit 2026 Hackathon GRID starter repository](https://github.com/cloud9esports/stl-hackathon-2026-grid-starter):

- `val/events_*.jsonl.zst` — GRID event feeds (857 VALORANT series, 2,078 games)
- `val-ability-supplements/*.jsonl.zst` — 3D cast position, aim direction, and velocity for every ability cast
- `meta/` — Teams, players, tournaments, agents, games, and rosters lookup tables

**License:** Proprietary hackathon data. Licensed only for building this project during the hackathon. Not redistributed. Not committed to this repository.

## ETL Pipeline (Extract → Transform → Load)

### Extract
Stream `.zst` compressed JSON Lines files using Python `zstandard` library. Each line is a GRID envelope containing one or more events (`player-used-ability`, `team-won-round`, `player-killed-player`, etc.). Streamed line-by-line — never decompressed to disk permanently.

### Transform
Normalize raw GRID events into relational tables:

| Table | Source | Purpose |
|-------|--------|---------|
| `maps` | `meta/games.csv` | Map catalog with GLB paths |
| `agents` | `meta/characters.csv` | Agent catalog with animation paths |
| `matches` | `val/series.csv` | Match metadata (tournament, stage, teams) |
| `games` | `meta/games.csv` | Individual maps within a series |
| `players` | `meta/players.csv` | Player registry |
| `rosters` | `meta/rosters.csv` | Player → team → agent → side per game |
| `rounds` | `team-won-round` events | Round boundaries, winners, bomb state |
| `utility_placements` | `player-used-ability` + ability supplement | Cast position, aim vector, ability type |
| `operator_tendencies` | `player-used-ability` (Operator) + `seriesState` | Buy rate, position, aggression level |

### Load
Insert normalized records into PostgreSQL + PostGIS. Spatial indexes on `utility_placements.position` for fast heatmap queries.

## Heatmap Algorithm

1. Query all `utility_placements` for a given map, side, agent, and ability.
2. Bin positions into spatial zones using PostGIS `ST_SnapToGrid`.
3. Count occurrences per zone → `round_count` / `sample_size`.
4. Normalize intensity: `min(1.0, round_count / 50.0)`.
5. Serve as JSON array of `{x, y, z, intensity, agent, ability, round_count, sample_size}`.
6. Frontend renders as Three.js `Points` with vertex colors (blue → yellow → red).

## Operator Tendency Algorithm

1. Filter `operator_tendencies` where `bought_operator = true`.
2. Group by player and position zone (500-unit grid cells).
3. Calculate:
   - **Buy rate:** rounds with Operator / total rounds
   - **Aggression level:** 1 (passive, back site) to 5 (aggressive, forward angle)
   - **Peek type:** derived from aim vector and position relative to cover
   - **Round time clustering:** 0–20s (early aggression) vs 20–40s (late hold)
4. Serve as position heatmap + preferred angles list.

## Evidence Standards

Every insight includes supporting evidence:

- **Sample size:** Number of rounds analyzed
- **Match metadata:** Tournament, stage, date, teams
- **Data source:** GRID Esports telemetry URL per match
- **Confidence:** Intensity scaled by sample size (low sample = transparent)

Coaches can filter by map, side, agent, player, and round range. A timeline scrubber replays specific rounds in 3D with agent models at GRID-recorded positions.

## Validation

- ETL verified against `meta/games.csv` row counts
- Heatmap point counts match `utility_placements` table counts
- Operator profiles cross-checked against `rosters.csv` agent assignments
- Coordinate transform validated by overlaying agent models on map GLBs at known GRID positions
