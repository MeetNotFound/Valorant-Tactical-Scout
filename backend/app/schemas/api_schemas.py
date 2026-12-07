from typing import List, Optional
from pydantic import BaseModel, ConfigDict
from datetime import datetime


class MatchOut(BaseModel):
    match_id: int
    tournament: Optional[str] = None
    stage: Optional[str] = None
    team1_name: Optional[str] = None
    team2_name: Optional[str] = None
    map: Optional[str] = None
    total_rounds: int = 0
    has_ability_supplement: bool = False

    model_config = ConfigDict(from_attributes=True)


class HeatmapPointOut(BaseModel):
    x: float
    y: float
    z: float = 0.0
    intensity: float
    agent: Optional[str] = None
    ability: Optional[str] = None
    round_count: int = 0
    sample_size: int = 0


class HeatmapOut(BaseModel):
    map_id: str
    points: List[HeatmapPointOut]
    total_rounds_analyzed: int


class OperatorPositionOut(BaseModel):
    x: float
    y: float
    aggression_level: int
    round_time_seconds: int
    count: int = 1


class OperatorProfileOut(BaseModel):
    player_id: str
    player_name: Optional[str] = None
    agent: Optional[str] = None
    operator_buy_rate: float
    total_rounds: int
    positions: List[OperatorPositionOut]
    preferred_angles: List[dict] = []


class EvidenceOut(BaseModel):
    total_matches_analyzed: int
    total_rounds_analyzed: int
    agents_covered: int
    maps_covered: List[str]
    data_source: str = "GRID Esports"


class AgentOut(BaseModel):
    agent_id: str
    name: str
    class_type: Optional[str] = None
    glb_idle_path: Optional[str] = None
    glb_walk_path: Optional[str] = None
    glb_aim_path: Optional[str] = None
    glb_cast_path: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)


class MapBoundsOut(BaseModel):
    map_id: str
    name: str
    grid_min: Optional[List[float]] = None
    grid_max: Optional[List[float]] = None