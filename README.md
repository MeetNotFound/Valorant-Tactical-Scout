# VALORANT Tactical Scout

**Category 1 (VAL/GC): VALORANT Tactical Scouting, Utility Placement & Operator Profiler**

A full-stack 3D tactical analysis platform for VALORANT esports coaches. Ingests official GRID esports telemetry, normalizes it into PostgreSQL, and visualizes utility placements, operator tendencies, and tactical insights on authentic Valorant maps with animated agent models.

---

## Hackathon Submission Checklist

| Requirement | Status | Location |
|-------------|--------|----------|
| Working project (live URL) | Deploy via Docker / Vercel + Render | `docker-compose.yml` |
| Code repository (public GitHub) | This repo | `.git/` |
| Demo video (max 3 min, YouTube) | 3-minute script below; still to record | `docs/` (screenshots) |
| Screenshots | Captured from the live app | `docs/*.png` |
| Methodology write-up | Below | `METHODOLOGY.md` |
| Tooling explanation (JetBrains) | Below | `TOOLING.md` |
| Category selection | Category 1 (VAL/GC) | Devpost submission |
| Open-source LICENSE file | MIT | `LICENSE` |

---

## Architecture

```
D:\Hackathon\Valorant-Tactical-Scout\
├── backend/                 # FastAPI + Python + SQLAlchemy + PostGIS
├── etl/                     # GRID .zst stream parser → PostgreSQL
├── frontend/                # React + TypeScript + Three.js + Vite
│   └── src/
├── docs/                    # Screenshots captured from the live app
├── docker-compose.yml       # Postgres + backend + frontend
└── README.md
```

Model assets live next to the repo in `D:\Hackathon\Models` and are mounted
read-only into the frontend container (`../Models:/app/public/models`), so no
symlinks are required.

---

## Feature Tour

![Focused match with the 3D utility heat layer](docs/dashboard-focus.png)

| Feature | What it does |
|---------|--------------|
| **Match focus** | Search a match (or open a shared `?match=` link) and the whole app re-scopes to it: map, round slider, heat layer, replay, evidence, anti-strat. The chip under the search bar carries the **series score** (`0–2`) plus event and stage. |
| **Shareable URLs** | Every filter and the active match live in the query string, so a copied link reproduces the sender's exact view. With no query string the last focused match is restored from local storage. |
| **3D utility heat layer** | Authentic map GLBs with GRID-recorded cast positions binned into a spatial heat layer. `🔥 Heat` in the toolbar toggles it; `Pan`, `Locations`, `Pre-aim` and `Cut away above level` change what is drawn. |
| **Round replay** | Scrub or play the timeline to walk each round in 3D with animated agent models. |
| **Evidence panel** | Every view states its sample size — matches, rounds, agents and maps behind the numbers. |
| **Export** | Heatmap CSV, match-list CSV, or a full JSON snapshot (filters + evidence + points). |
| **Skeletons & error toasts** | Panels show loading skeletons while fetching; a failed request raises a toast instead of leaving an empty panel. |

### Analytics hub

![Momentum chart for the focused match](docs/analytics-momentum.png)

Seven tabs, each scoped to the focused match — or to the whole dataset when
nothing is focused:

| Tab | Contents |
|-----|----------|
| 📈 **Momentum** | Per-round win trace for both sides plus a rolling 5-round win share. |
| 🎯 **Duels** | Opening duels / first bloods (share and weapons) and post-plant conversion (plant rate, post-plant win rate, defuses, win types). |
| 💰 **Economy** | Round outcomes broken down by your buy versus the opponent's buy. |
| 🧬 **Comps** | Agent compositions and their win rates; the min-games floor drops to 1 for a focused match. |
| 🏆 **Standings** | Tournament table — focusing a match auto-selects its tournament and highlights both teams' rows. |
| ⚔️ **H2H** | Head-to-head series between two teams, preselected from the focused match. |
| 🔮 **Sandbox** | "What would I do?" — model a side, buy and agent scenario against the same data. |

![Standings with both focused teams highlighted](docs/analytics-standings.png)

### Anti-strat

A rules engine over side splits, pistols, post-plants, map pool and Operator
impact. While a match is focused the team dropdown offers **only that match's
two sides** (defaulting to team 1), so the findings describe the game on
screen rather than every team in the dataset.

![Anti-strat findings for the focused match](docs/antistrat-focused.png)

### Rest of the toolbar

- **Player career page** — totals, per-map and per-agent splits, recent games (pick a player first).
- **Match browser** — search events or teams, scope the heatmap to an entire tournament.
- **Playbook** — save/load filter setups and coach notes (stored locally).
- **Self-Scout** — analyse Cloud9: roster filter, player list and anti-strat all switch to C9.
- **Operator profiler** — aggression profiles and preferred angles for the selected player.

---

## Demo Script (3 minutes)

| Time | Beat |
|------|------|
| 0:00–0:20 | **Open a match.** Search `LOUD`, pick *Evil Geniuses (1) vs LOUD*. The chip shows the `0–2` series score and the map, round slider, heat layer and replay all re-scope to it. |
| 0:20–0:50 | **Read the round story.** Analytics → **Momentum** to see where the series turned, then **Duels** for first bloods and post-plant conversion. |
| 0:50–1:20 | **Economics.** Analytics → **Economy**: which buys actually won rounds. |
| 1:20–1:50 | **What to call.** Close Analytics, open **Anti-Strat** — the team dropdown offers only the two sides in this match, and every finding is computed from these rounds. |
| 1:50–2:20 | **Context.** Analytics → **Standings** highlights both teams in their tournament table; **H2H** preselects the pair. |
| 2:20–2:40 | **Hand it over.** Copy the URL — it reproduces this exact view for the judge — then Export → **Snapshot JSON**. |
| 2:40–3:00 | **Evidence.** Point at the evidence panel: every number states the matches and rounds behind it. |

---

## Data Pipeline

**Source:** Cloud9's `stl-hackathon-2026-grid-starter` repository (cloned alongside this project, never committed).

1. **Extract:** Stream `.zst` compressed JSONL files from `val/events_*.jsonl.zst` and `val-ability-supplements/*.jsonl.zst`
2. **Transform:** Parse GRID envelopes → normalize into relational tables (`matches`, `games`, `rounds`, `players`, `rosters`, `utility_placements`, `operator_tendencies`)
3. **Load:** Insert into PostgreSQL + PostGIS for spatial heatmap queries
4. **Serve:** FastAPI REST API serves aggregates to React frontend
5. **Visualize:** Three.js renders authentic Valorant map GLBs with animated agent models at GRID-recorded coordinates

---

## Getting Started

### Prerequisites
- Docker & Docker Compose
- Node.js 18+ (for frontend dev without Docker)
- Python 3.11+ (for backend dev without Docker)

### 1. Clone GRID data (required, do NOT commit)
```bash
cd D:\Hackathon
git clone --filter=blob:none --sparse https://github.com/cloud9esports/stl-hackathon-2026-grid-starter.git stl-hackathon-2026-grid-starter-main
cd stl-hackathon-2026-grid-starter-main
git sparse-checkout set val val-ability-supplements meta
```
> The target directory name matters: `docker-compose.yml` mounts
> `../stl-hackathon-2026-grid-starter-main` by default. Cloning without the
> explicit name produces `stl-hackathon-2026-grid-starter`, and Docker then
> *creates an empty directory* at the mounted path instead of failing — the
> ETL finds no events and the app comes up with zero data and no clear error.
> If your data lives elsewhere, set `GRID_DATA_DIR` rather than editing compose:
> ```bash
> GRID_DATA_DIR=../my-grid-folder docker compose up -d
> ```

### 2. Provide the 3D agent models (optional, do NOT commit)
The character GLBs are Riot IP and stay out of git, so a fresh clone has none.
Without them the app still runs — agents render as placeholder geometry — but
the 3D characters are missing. `docker-compose.yml` mounts `../Models` by
default; point `MODELS_DIR` at your own copy if it lives elsewhere:
```bash
MODELS_DIR=../Models docker compose up -d
```
Expected layout: `Agents/<Agent>/<Agent>_Idle.glb` and
`Agents/<Agent>/<Agent>_Walk_Forward.glb` for each agent you want rendered.

### 3. Run with Docker
```bash
cd D:\Hackathon\Valorant-Tactical-Scout
docker compose up -d
```
- Frontend: http://localhost:5173
- Backend API: http://localhost:8000
- API Docs: http://localhost:8000/docs

Confirm the mounts landed before ingesting — a wrong path shows up as an empty
directory here rather than as an error later:
```bash
docker compose exec backend ls /data/grid
docker compose exec frontend ls /app/public/models/Agents | head
```

### 4. Ingest data
```bash
docker compose exec -T backend python /etl/ingest_grid.py --match-id 2748743
# or ingest all series (long-running, commits per series):
docker compose exec -T backend python /etl/ingest_grid.py --all
```

### 5. Backfill the analytics aggregates
The analytics tabs read `round_stats` and `player_game_stats`, which are
derived from the raw events rather than ingested directly:
```bash
docker compose exec -T backend python /etl/backfill_round_stats.py
```
Re-runs are safe (`ON CONFLICT DO NOTHING`); delete the rows first to refresh
an existing range. Inserts are chunked to stay under asyncpg's 32,767-parameter
limit, so a full rebuild is one command.

---

## Methodology (Summary)

We process official GRID VALORANT telemetry to answer two coaching questions:

1. **Where does the opponent place utility?** We parse `player-used-ability` events joined with the ability supplement to get precise 3D cast positions and aim vectors. These are binned into spatial heatmaps per map, side, and agent.

2. **How does the opponent use the Operator?** We track `bought_operator` state, player positions, aim vectors, round time, and outcomes to build aggression profiles and preferred angle heatmaps.

All insights carry evidence: sample size, rounds analyzed, match metadata. Coaches can filter by map, side, agent, and round range, then scrub a timeline to replay specific rounds in 3D.

---

## JetBrains Tooling Explanation

| Tool | Role in Project |
|------|----------------|
| **PyCharm Professional** | Primary IDE for FastAPI backend, SQLAlchemy models, ETL pipeline, PostgreSQL query debugging, Git version control |
| **DataGrip** | PostgreSQL + PostGIS schema design, spatial query optimization, ER diagram visualization, data inspection of `utility_placements` and `operator_tendencies` |
| **WebStorm** | React + TypeScript frontend, Three.js WebGL debugging, Vite configuration, API integration, deployment configuration |
| **JetBrains Air / Junie** (optional) | Boilerplate generation for API routes, code review of ETL logic, explaining complex coordinate transform math |

These tools satisfy the hackathon requirement: *"built using at least one JetBrains tool."*

---

## License

MIT License. See `LICENSE`.

**Data Note:** GRID esports data from Cloud9's `stl-hackathon-2026-grid-starter` is proprietary and licensed only for hackathon use. Do not redistribute. This repository contains code only.

**Asset Note:** Valorant agent and map 3D models are Riot Games IP. They come
from third-party model sites, are used locally for demonstration only, and are
**not** committed to this repository (see `.gitignore`) or redistributed with it.
Only the code in this repo is MIT-licensed.