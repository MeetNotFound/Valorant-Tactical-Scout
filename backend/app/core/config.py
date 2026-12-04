from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    DATABASE_URL: str = "postgresql+asyncpg://scout:scout@localhost:5432/valorant_scout"
    DATA_DIR: str = "../stl-hackathon-2026-grid-starter-main"
    ENV: str = "development"
    API_V1_STR: str = "/api/v1"

    class Config:
        env_file = ".env"


settings = Settings()