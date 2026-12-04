from typing import List, Optional
from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select

from app.db.session import get_db
from app.models.sql_models import Agent
from app.schemas.api_schemas import AgentOut

router = APIRouter()


@router.get("", response_model=List[AgentOut])
async def list_agents(
    db: AsyncSession = Depends(get_db),
    class_type: Optional[str] = Query(None),
    limit: int = Query(50, le=100),
    offset: int = Query(0, ge=0),
):
    stmt = select(Agent)

    if class_type:
        stmt = stmt.where(Agent.class_type == class_type)

    stmt = stmt.limit(limit).offset(offset)
    result = await db.execute(stmt)
    agents = result.scalars().all()
    return agents