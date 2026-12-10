from fastapi import APIRouter

from api.v1.endpoints import matches, heatmap, operator, evidence, agents, maps, timeline, antistrat

api_router = APIRouter()

api_router.include_router(matches.router, prefix="/matches", tags=["matches"])
api_router.include_router(timeline.router, prefix="/timeline", tags=["timeline"])
api_router.include_router(heatmap.router, prefix="/heatmap", tags=["heatmap"])
api_router.include_router(operator.router, prefix="/operator", tags=["operator"])
api_router.include_router(evidence.router, prefix="/evidence", tags=["evidence"])
api_router.include_router(antistrat.router, prefix="/antistrat", tags=["antistrat"])
api_router.include_router(agents.router, prefix="/agents", tags=["agents"])
api_router.include_router(maps.router, prefix="/maps", tags=["maps"])