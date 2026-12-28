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
    team1_id: Optional[str] = None
    team2_id: Optional[str] = None
    map: Optional[str] = None
    # map names in game order, derived from `games` - the match list shows
    # the series' maps without an N+1 detail fetch per row
    maps: List[str] = []
    total_rounds: int = 0
    has_ability_supplement: bool = False
    # series score (maps won), derived from `games.winner_team_id`
    team1_score: int = 0
    team2_score: int = 0
    winner_team_id: Optional[str] = None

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


class PlayerStatOut(BaseModel):
    """Bulk aggregate stat line - the sortable roster table's row.

    Same math as the per-player career page (W-L from game winners,
    K/D and ADR from the per-game stat lines) but grouped across every
    player in one query instead of one request per player.
    """

    player_id: str
    name: Optional[str] = None
    team: Optional[str] = None
    # every side this player actually played for, most games first (players
    # often turn out for several clubs across a season - `team` is the latest)
    teams: List[str] = []
    games: int = 0
    rounds: int = 0
    wins: int = 0
    losses: int = 0
    win_rate: Optional[float] = None
    kills: int = 0
    deaths: int = 0
    assists: int = 0
    kd: Optional[float] = None
    kda: Optional[float] = None
    # average damage per round (the honest stand-in for ACS)
    adr: Optional[float] = None
    hs_rate: Optional[float] = None
    multikills: int = 0
    top_agent_id: Optional[str] = None
    top_agent: Optional[str] = None
    role: Optional[str] = None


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


class MapStatOut(BaseModel):
    """How a map plays across the dataset: series count plus the
    attack/defense round split (the map-pool headline is the attack
    round win rate - a map's lean)."""

    map_id: str
    name: str
    games: int = 0
    # rounds with a known attacker outcome (the rate denominators)
    rounds: int = 0
    atk_won: int = 0
    def_won: int = 0
    atk_win_rate: Optional[float] = None
    def_win_rate: Optional[float] = None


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


# ---------------------------------------------------------------------------
# Round analytics (round_stats backfill): momentum, opening duels,
# post-plant conversion, economy / buy-phase.
# ---------------------------------------------------------------------------


class MomentumPointOut(BaseModel):
    """One round on the momentum chart: cumulative round wins plus a running
    win probability (share of the last `window` rounds won by team1)."""

    round_index: int  # 0-based index across the scoped rounds
    game_id: str
    round_number: int
    winner_team_id: Optional[str] = None
    win_type: Optional[str] = None
    team1_wins: int = 0
    team2_wins: int = 0
    # team1's share of rounds won in the trailing window (0..1), null early
    momentum: Optional[float] = None


class MomentumOut(BaseModel):
    team1_id: Optional[str] = None
    team1_name: Optional[str] = None
    team2_id: Optional[str] = None
    team2_name: Optional[str] = None
    window: int = 5
    points: List[MomentumPointOut] = []


class OpeningDuelsOut(BaseModel):
    """First-ball stats: who draws first blood, and whether it converts."""

    rounds_with_first_blood: int = 0
    first_bloods_team1: int = 0
    first_bloods_team2: int = 0
    # share of first bloods that went to team1 (0..1)
    team1_first_blood_rate: Optional[float] = None
    # rounds won by the team that drew first blood
    converted_team1: int = 0
    converted_team2: int = 0
    conversion_rate: Optional[float] = None  # overall, 0..1
    # first-blood rate -> round win, split by the side that got it
    attack_fb_rounds: int = 0
    attack_fb_won: int = 0
    defend_fb_rounds: int = 0
    defend_fb_won: int = 0
    by_weapon: List[dict] = []  # {weapon, count, win_rate}
    top_openers: List[dict] = []  # {player_id, name, first_bloods, conversion}


class PostPlantOut(BaseModel):
    """Spike conversion: plants, holds, defuses."""

    rounds_planted: int = 0
    total_rounds: int = 0
    plant_rate: Optional[float] = None
    # rounds where the attacking side planted AND won the round
    post_plant_won: int = 0
    post_plant_win_rate: Optional[float] = None
    # rounds where defenders defused
    defuses: int = 0
    defuse_rate: Optional[float] = None  # of planted rounds
    # win type breakdown across the scope
    by_win_type: List[dict] = []  # {win_type, count}
    # post-plant hold rate by the planting team
    by_team: List[dict] = []  # {team_id, name, planted, held, hold_rate}


class BuyTierOut(BaseModel):
    """One buy tier row for the economy analyzer."""

    tier: str  # full | force | eco
    rounds: int = 0
    wins: int = 0
    win_rate: Optional[float] = None
    avg_loadout: Optional[float] = None
    avg_money: Optional[float] = None


class EconomyOut(BaseModel):
    """Buy-phase analyzer: how buy tier and loadout advantage decide rounds."""

    total_rounds: int = 0
    tiers: List[BuyTierOut] = []
    # win rate when this side out-buys the opponent, bucketed by loadout gap
    advantage_buckets: List[dict] = []  # {bucket, rounds, win_rate}
    # round-win rate by side for reference
    attack_win_rate: Optional[float] = None
    defend_win_rate: Optional[float] = None
    # upset watch: eco-tier team beating a full-buy opponent
    eco_upsets: int = 0
    full_buy_rounds: int = 0


# ---------------------------------------------------------------------------
# Player career pages
# ---------------------------------------------------------------------------


class PlayerCareerGameOut(BaseModel):
    match_id: int
    game_id: str
    map_id: Optional[str] = None
    tournament: Optional[str] = None
    scheduled_start: Optional[datetime] = None
    team_id: Optional[str] = None
    opponent: Optional[str] = None
    agent_id: Optional[str] = None
    won: Optional[bool] = None
    kills: int = 0
    deaths: int = 0
    assists: int = 0
    headshots: int = 0
    damage_dealt: int = 0
    multikills: int = 0


class PlayerCareerOut(BaseModel):
    player_id: str
    name: Optional[str] = None
    team: Optional[str] = None
    games: int = 0
    rounds: int = 0
    wins: int = 0
    losses: int = 0
    win_rate: Optional[float] = None
    kills: int = 0
    deaths: int = 0
    assists: int = 0
    kda: Optional[float] = None
    kd: Optional[float] = None
    headshots: int = 0
    hs_rate: Optional[float] = None
    avg_damage: Optional[float] = None  # per game
    multikills: int = 0
    # opening-duel record from round_stats
    first_bloods: int = 0
    first_blood_deaths: int = 0
    # per-map and per-agent splits
    by_map: List[dict] = []
    by_agent: List[dict] = []
    recent_games: List[PlayerCareerGameOut] = []


# ---------------------------------------------------------------------------
# Agent composition analyzer
# ---------------------------------------------------------------------------


class CompOut(BaseModel):
    """One team composition (set of agents) and how it performed."""

    agents: List[str] = []
    games: int = 0
    wins: int = 0
    win_rate: Optional[float] = None
    maps: List[str] = []


class AgentCompOut(BaseModel):
    map_id: Optional[str] = None
    min_games: int = 1
    comps: List[CompOut] = []
    # team-games with roster data (each game contributes up to 2) - the
    # denominator for turning agents[].games into a pick rate
    team_games: int = 0
    # per-agent presence + win rate (across the scoped games)
    agents: List[dict] = []  # {agent_id, name, games, wins, win_rate}
    # agent pairings that over/under-perform together
    pairings: List[dict] = []  # {a, b, games, win_rate, lift}


# ---------------------------------------------------------------------------
# Tournament standings + head-to-head compare
# ---------------------------------------------------------------------------


class StandingsRowOut(BaseModel):
    team_id: str
    team_name: Optional[str] = None
    matches_played: int = 0
    wins: int = 0
    losses: int = 0
    maps_won: int = 0
    maps_lost: int = 0
    rounds_won: int = 0
    rounds_lost: int = 0
    round_diff: int = 0
    points: int = 0  # 3 / 1 / 0 win-loss-tie convention


class StandingsOut(BaseModel):
    tournament: Optional[str] = None
    stage: Optional[str] = None
    rows: List[StandingsRowOut] = []


class CompareOut(BaseModel):
    """Head-to-head between two teams."""

    team_a: str
    team_b: str
    team_a_name: Optional[str] = None
    team_b_name: Optional[str] = None
    series_played: int = 0
    series_a_wins: int = 0
    series_b_wins: int = 0
    maps_a_wins: int = 0
    maps_b_wins: int = 0
    rounds_a_won: int = 0
    rounds_b_won: int = 0
    # first-blood / post-plant edges across their meetings
    first_blood_a: int = 0
    first_blood_b: int = 0
    matches: List[dict] = []  # recent meetings, newest first


# ---------------------------------------------------------------------------
# "What would I do" sandbox: scenario -> modelled round win probability
# ---------------------------------------------------------------------------


class SandboxScenarioIn(BaseModel):
    side: str = "attack"  # attack | defend
    my_tier: str = "full"  # full | force | eco
    opp_tier: str = "full"
    map_id: Optional[str] = None
    agent_id: Optional[str] = None
    round_number: Optional[int] = None


class SandboxOutcomeOut(BaseModel):
    """Historical win probability for a buy scenario, with sample size."""

    win_rate: Optional[float] = None
    rounds: int = 0
    # what history says about each of your possible buys vs the opponent
    alternatives: List[dict] = []  # {tier, win_rate, rounds}
    # supporting context
    side_win_rate: Optional[float] = None
    note: Optional[str] = None


# --- ML: round win-probability model -------------------------------------- #


class ModelStatusOut(BaseModel):
    """Model card: readiness + holdout metrics + training freshness."""

    ready: bool
    retraining: bool = False
    reason: Optional[str] = None
    n_samples: Optional[int] = None
    auc: Optional[float] = None
    accuracy: Optional[float] = None
    trained_at: Optional[str] = None
    fingerprint: Optional[str] = None


class ContributionOut(BaseModel):
    """One feature's push on the round's win probability (percentage points)."""

    key: str
    label: str
    value: float
    pp: float


class CounterfactualOut(BaseModel):
    """Predicted probability if exactly one thing had gone differently."""

    key: str
    label: str
    p: float
    delta_pp: float


class RoundMLOut(BaseModel):
    """Baseline prediction + contributions + counterfactuals for one round."""

    ready: bool
    reason: Optional[str] = None
    game_id: str
    round_number: int
    map_id: Optional[str] = None
    attacker_team_id: Optional[str] = None
    defender_team_id: Optional[str] = None
    winner_team_id: Optional[str] = None
    p_attacker: Optional[float] = None
    p_defender: Optional[float] = None
    contributions: List[ContributionOut] = []
    counterfactuals: List[CounterfactualOut] = []
    n_samples: Optional[int] = None
    auc: Optional[float] = None


class RibbonPoint(BaseModel):
    t: float
    p: float


class GameRoundPoint(BaseModel):
    """One round of the match through the model's eyes."""

    round: int
    p: float
    predicted_attacker: bool
    attacker_won: Optional[bool] = None


class GameMLOut(BaseModel):
    """Baseline curve across a whole match (powers the scrubber ribbon)."""

    ready: bool
    reason: Optional[str] = None
    game_id: str
    map_id: Optional[str] = None
    points: List[GameRoundPoint] = []
    n_samples: Optional[int] = None
    auc: Optional[float] = None


class RibbonOut(BaseModel):
    """P(attacker wins) sampled across the round as events unfold."""

    ready: bool
    reason: Optional[str] = None
    game_id: str
    round_number: int
    duration_s: float = 0.0
    points: List[RibbonPoint] = []
    fb_t: Optional[float] = None
    plant_t: Optional[float] = None
    baseline_p: Optional[float] = None


class MLFact(BaseModel):
    key: str
    label: str
    value: str
    detail: str


class InsightsOut(BaseModel):
    """Server-computed team readout - regenerates whenever data changes."""

    ready: bool
    team: str
    rounds: int = 0
    facts: List[MLFact] = []
    model: Optional[ModelStatusOut] = None
