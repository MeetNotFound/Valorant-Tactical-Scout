from typing import List, Optional
from pydantic import BaseModel, ConfigDict
from datetime import datetime


class MatchOut(BaseModel):
    match_id: int
    tournament: Optional[str] = None
    stage: Optional[str] = None
    scheduled_start: Optional[datetime] = None
    team1_name: Optional[str] = None
    team2_name: Optional[str] = None
    map: Optional[str] = None
    total_rounds: int = 0
    has_ability_supplement: bool = False

    model_config = ConfigDict(from_attributes=True)


class TournamentBriefOut(BaseModel):
    """One dropdown row for the match browser."""

    tournament: str
    match_count: int = 0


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
    # Every ability present in the filter window (unfiltered by `ability_name`)
    # so the UI can keep its ability dropdown populated while filtering points.
    abilities: List[str] = []
    total_rounds_analyzed: int


class OperatorPositionOut(BaseModel):
    x: float
    y: float
    aggression_level: int
    round_time_seconds: int
    count: int = 1
    aim_x: Optional[float] = None
    aim_y: Optional[float] = None


class OperatorProfileOut(BaseModel):
    player_id: str
    player_name: Optional[str] = None
    agent: Optional[str] = None
    operator_buy_rate: float
    total_rounds: int
    operator_rounds: int = 0
    aggression_avg: Optional[float] = None
    positions: List[OperatorPositionOut]
    preferred_angles: List[dict] = []


class PlayerBriefOut(BaseModel):
    player_id: str
    name: Optional[str] = None
    team: Optional[str] = None


class GameBriefOut(BaseModel):
    """One game (map) of a match, with how many rounds were ingested - the
    match focus uses it to pick the map and bound the round slider."""

    game_id: str
    map_id: str
    game_number: Optional[int] = None
    round_count: int = 0


class MatchDetailOut(MatchOut):
    """Match plus its games and roster: everything the frontend needs to
    re-scope the whole app to one match in a single request."""

    games: List[GameBriefOut] = []
    players: List[PlayerBriefOut] = []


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


class TimelinePlayerOut(BaseModel):
    player_id: str
    name: Optional[str] = None
    agent_id: Optional[str] = None
    team_id: Optional[str] = None
    side: Optional[str] = None


class TimelineFrameOut(BaseModel):
    """One position sample. `p` is flat [x0, y0, x1, y1, ...] aligned to
    `players`, with null where a player had no position yet. `v` is the
    matching flat aim direction [vx0, vy0, ...] from GRID's `view` vector
    (horizontal components) - feeds the pre-aim ray overlay."""

    t: float
    p: List[Optional[float]]
    v: Optional[List[Optional[float]]] = None


class TimelineEventOut(BaseModel):
    """An in-round action, `t` seconds after the round started."""

    t: float
    type: str  # ability | kill | plant | defuse | round_end
    player_id: Optional[str] = None
    target_id: Optional[str] = None
    ability: Optional[str] = None
    category: Optional[str] = None
    x: Optional[float] = None
    y: Optional[float] = None


class TimelineOut(BaseModel):
    map_id: str
    round_number: int
    game_id: str
    match_id: int
    duration_s: float
    players: List[TimelinePlayerOut]
    frames: List[TimelineFrameOut]
    events: List[TimelineEventOut]
    winner_team_id: Optional[str] = None
    bomb_planted: bool = False

class AntiStratFinding(BaseModel):
    """One rules-engine recommendation."""

    key: str
    title: str
    detail: str
    severity: str = "info"  # good | info | warn
    value: Optional[float] = None


class AntiStratOut(BaseModel):
    team: Optional[str] = None
    findings: List[AntiStratFinding]
