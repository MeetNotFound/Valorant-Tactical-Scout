# VALORANT Tactical Scout

**Category 1 (VAL/GC): VALORANT Tactical Scouting, Utility Placement & Operator Profiler**

A full-stack 3D tactical analysis platform for VALORANT esports coaches. Ingests official GRID esports telemetry, normalizes it into PostgreSQL, and visualizes utility placements, operator tendencies, and tactical insights on authentic Valorant maps with animated agent models.

---

## Hackathon Submission Checklist

| Requirement | Status | Location |
|-------------|--------|----------|
| Working project (live URL) | Deploy via Docker / Vercel + Render | `docker-compose.yml` |
| Code repository (public GitHub) | This repo | `.git/` |
| Demo video (max 3 min, YouTube) | To be recorded | `/docs` |
| Methodology write-up | Below | `METHODOLOGY.md` |
| Tooling explanation (JetBrains) | Below | `TOOLING.md` |
| Category selection | Category 1 (VAL/GC) | Devpost submission |
| Open-source LICENSE file | MIT | `LICENSE` |

---

## Architecture

```
D:\Hackathon\valorant-scout\
├── backend/                 # FastAPI + Python + SQLAlchemy + PostGIS
├── etl/                     # GRID .zst stream parser → PostgreSQL
├── frontend/                # React + TypeScript + Three.js + Vite
│   ├── public/models/       # Agent & map GLB files (symlinked locally)
│   └── src/
├── docker-compose.yml       # Postgres + backend + frontend
└── README.md
```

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
git clone --filter=blob:none --sparse https://github.com/cloud9esports/stl-hackathon-2026-grid-starter.git
cd stl-hackathon-2026-grid-starter
git sparse-checkout set val val-ability-supplements meta
```

### 2. Symlink model assets
```bash
cd D:\Hackathon\valorant-scout\frontend\public
mklink /D models D:\Hackathon\Models
```
This maps `frontend/public/models/agents/` → `D:\Hackathon\Models\Agents\` and `frontend/public/models/maps/` → `D:\Hackathon\Models\Maps\`.

### 3. Run with Docker
```bash
cd D:\Hackathon\valorant-scout
docker-compose up --build
```
- Frontend: http://localhost:5173
- Backend API: http://localhost:8000
- API Docs: http://localhost:8000/docs

### 4. Ingest data
```bash
docker exec valorant_backend python etl/ingest_grid.py --match-id 2748743
# or ingest all:
docker exec valorant_backend python etl/ingest_grid.py --all
```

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

**Asset Note:** Valorant agent and map 3D models are Riot Games IP, used locally for demonstration only. Not committed to this repository.