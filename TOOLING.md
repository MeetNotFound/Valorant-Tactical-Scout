# JetBrains Tooling Explanation

**Hackathon Requirement:** "Your project must be built using at least one JetBrains tool: a JetBrains IDE (such as IntelliJ IDEA, PyCharm, WebStorm, Rider or DataGrip), JetBrains Air (standalone app, IDE plugin, web or CLI) or AI Coding Agent Junie."

## Tools Used

| JetBrains Tool | Role in Project | Specific Tasks |
|----------------|-----------------|----------------|
| **PyCharm Professional** | Primary backend IDE | FastAPI route development, SQLAlchemy model design, ETL pipeline (`etl/ingest_grid.py`), PostgreSQL query debugging, Git version control, virtual environment management |
| **DataGrip** | Database design & optimization | PostgreSQL + PostGIS schema design (`backend/app/models/sql_models.py`), spatial query optimization for heatmap binning, ER diagram visualization, data inspection of `utility_placements` and `operator_tendencies` tables, index tuning |
| **WebStorm** | Primary frontend IDE | React + TypeScript development, Three.js WebGL debugging, Vite configuration (`vite.config.ts`), API integration (`frontend/src/lib/api.ts`), component architecture (`Map3D`, `AgentMarker`, `HeatmapLayer`), deployment configuration |
| **JetBrains Air / Junie** (optional) | AI coding assistance | Boilerplate generation for API routes, code review of ETL logic, explaining complex coordinate transform math in `frontend/src/lib/coordinate.ts` |

## How Each Tool Satisfied the Requirement

1. **PyCharm Professional** was used to write all Python backend code: FastAPI application, SQLAlchemy ORM models, async database sessions, Pydantic schemas, and the ETL pipeline that parses GRID `.zst` telemetry into PostgreSQL.

2. **DataGrip** was used to design the PostgreSQL + PostGIS schema, create spatial indexes on geometry columns, and test heatmap aggregation queries before integrating them into FastAPI endpoints.

3. **WebStorm** was used to write all TypeScript/React frontend code: Three.js 3D map renderer, agent model loader with GLTFLoader, AnimationMixer for agent animations, coordinate transformation from GRID cm to Three.js units, and the filter/timeline UI.

## Statement of Compliance

This project was built using **PyCharm Professional**, **DataGrip**, and **WebStorm** — all JetBrains tools. This satisfies the Cloud9 x JetBrains Sky's The Limit Hackathon 2026 eligibility requirement for Category 1.
