from contextlib import asynccontextmanager
from sqlalchemy import text
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.core.config import settings
from app.db.base import Base
from app.db.session import engine
from api.v1.api import api_router


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Render's Postgres starts with no extensions; the geometry columns need
    # postgis before create_all runs. Own transaction: if this fails (fresh
    # database where the dashboard psql step hasn't run yet), the failure must
    # not poison the schema transaction below - that error stays explicit.
    try:
        async with engine.begin() as conn:
            await conn.execute(text("CREATE EXTENSION IF NOT EXISTS postgis"))
    except Exception as exc:  # noqa: BLE001 - startup must stay diagnosable
        print(f"[startup] postgis not installable yet ({exc}); retry after "
              "running CREATE EXTENSION postgis via the database's psql")

    # Create all database tables on startup (idempotent)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        # Create indexes if not exists (idempotent for re-runs)
        await conn.execute(text(
            "CREATE INDEX IF NOT EXISTS idx_utility_placements_position "
            "ON utility_placements USING gist (position)"
        ))
        await conn.execute(text(
            "CREATE INDEX IF NOT EXISTS idx_utility_placements_agent "
            "ON utility_placements (agent_id)"
        ))
        await conn.execute(text(
            "CREATE INDEX IF NOT EXISTS idx_utility_placements_round "
            "ON utility_placements (round_id)"
        ))
        await conn.execute(text(
            "CREATE INDEX IF NOT EXISTS idx_utility_placements_ability "
            "ON utility_placements (ability_name)"
        ))
        await conn.execute(text(
            "CREATE INDEX IF NOT EXISTS idx_operator_tendencies_player "
            "ON operator_tendencies (player_id)"
        ))
        await conn.execute(text(
            "CREATE INDEX IF NOT EXISTS idx_operator_tendencies_round "
            "ON operator_tendencies (round_id)"
        ))
    # Train the round win-probability model in the background - never in the
    # request path, so page load stays fast and /ml/* answers ready:false
    # until the first fit lands.
    try:
        from app.ml import model as ml_model

        ml_model.start_training()
    except Exception as exc:  # noqa: BLE001 - ML must not block startup
        print(f"[startup] ML training not started: {exc}")
    yield


app = FastAPI(
    title="VALORANT Tactical Scout API",
    description="3D tactical scouting platform for Cloud9 x JetBrains Sky's The Limit Hackathon 2026",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(api_router, prefix=settings.API_V1_STR)


@app.get("/")
async def root():
    return {
        "name": "VALORANT Tactical Scout API",
        "version": "1.0.0",
        "status": "running",
        "docs": "/docs",
    }


@app.get("/health")
async def health():
    return {"status": "healthy"}