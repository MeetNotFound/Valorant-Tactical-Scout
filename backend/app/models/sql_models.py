from sqlalchemy import (
    Column,
    Integer,
    String,
    BigInteger,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Text,
)
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from app.db.base import Base
from geoalchemy2 import Geometry


class Map(Base):
    __tablename__ = "maps"

    map_id = Column(String(50), primary_key=True)
    name = Column(String(100), nullable=False)
    glb_path = Column(String(255), nullable=False)
    bounds_min = Column(Geometry("POINT", srid=4326), nullable=True)
    bounds_max = Column(Geometry("POINT", srid=4326), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    games = relationship("Game", back_populates="map")


class Agent(Base):
    __tablename__ = "agents"

    agent_id = Column(String(50), primary_key=True)
    name = Column(String(100), nullable=False)
    class_type = Column(String(50), nullable=True)  # Sentinel, Controller, etc.
    glb_idle_path = Column(String(255), nullable=True)
    glb_walk_path = Column(String(255), nullable=True)
    glb_aim_path = Column(String(255), nullable=True)
    glb_cast_path = Column(String(255), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    placements = relationship("UtilityPlacement", back_populates="agent")
    tendencies = relationship("OperatorTendency", back_populates="agent")


class Match(Base):
    __tablename__ = "matches"

    match_id = Column(BigInteger, primary_key=True)
    tournament = Column(String(200), nullable=True)
    stage = Column(String(100), nullable=True)
    scheduled_start = Column(DateTime(timezone=True), nullable=True)
    team1_id = Column(String(100), nullable=True)
    team2_id = Column(String(100), nullable=True)
    team1_name = Column(String(100), nullable=True)
    team2_name = Column(String(100), nullable=True)
    total_rounds = Column(Integer, default=0)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    games = relationship("Game", back_populates="match")


class Game(Base):
    __tablename__ = "games"

    game_id = Column(String(100), primary_key=True)
    match_id = Column(BigInteger, ForeignKey("matches.match_id"), nullable=False)
    map_id = Column(String(50), ForeignKey("maps.map_id"), nullable=False)
    game_number = Column(Integer, nullable=True)
    patch = Column(String(50), nullable=True)
    started_at = Column(DateTime(timezone=True), nullable=True)
    finished = Column(Boolean, default=False)
    winner_team_id = Column(String(100), nullable=True)

    match = relationship("Match", back_populates="games")
    map = relationship("Map", back_populates="games")
    rounds = relationship("Round", back_populates="game")
    rosters = relationship("Roster", back_populates="game")


class Player(Base):
    __tablename__ = "players"

    player_id = Column(String(100), primary_key=True)
    name = Column(String(100), nullable=True)
    latest_team_id = Column(String(100), nullable=True)
    latest_team_name = Column(String(100), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    placements = relationship("UtilityPlacement", back_populates="player")
    tendencies = relationship("OperatorTendency", back_populates="player")
    rosters = relationship("Roster", back_populates="player")


class Roster(Base):
    __tablename__ = "rosters"

    roster_id = Column(Integer, primary_key=True, autoincrement=True)
    game_id = Column(String(100), ForeignKey("games.game_id"), nullable=False)
    player_id = Column(String(100), ForeignKey("players.player_id"), nullable=False)
    team_id = Column(String(100), nullable=True)
    side = Column(String(10), nullable=True)  # attack / defend
    character_id = Column(String(50), ForeignKey("agents.agent_id"), nullable=True)
    character_name = Column(String(100), nullable=True)

    game = relationship("Game", back_populates="rosters")
    player = relationship("Player", back_populates="rosters")


class Round(Base):
    __tablename__ = "rounds"

    round_id = Column(String(100), primary_key=True)
    game_id = Column(String(100), ForeignKey("games.game_id"), nullable=False)
    round_number = Column(Integer, nullable=False)
    side = Column(String(10), nullable=True)
    winner_team_id = Column(String(100), nullable=True)
    bomb_planted = Column(Boolean, default=False)
    round_time_seconds = Column(Integer, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    game = relationship("Game", back_populates="rounds")
    placements = relationship("UtilityPlacement", back_populates="round")
    tendencies = relationship("OperatorTendency", back_populates="round")


class UtilityPlacement(Base):
    __tablename__ = "utility_placements"

    placement_id = Column(BigInteger, primary_key=True, autoincrement=True)
    round_id = Column(String(100), ForeignKey("rounds.round_id"), nullable=False)
    player_id = Column(String(100), ForeignKey("players.player_id"), nullable=False)
    agent_id = Column(String(50), ForeignKey("agents.agent_id"), nullable=False)
    ability_name = Column(String(100), nullable=False)
    ability_category = Column(String(50), nullable=True)  # placeable, recon, flash, stall
    cast_x = Column(Float, nullable=False)
    cast_y = Column(Float, nullable=False)
    cast_z = Column(Float, nullable=False, default=0.0)
    aim_x = Column(Float, nullable=True)
    aim_y = Column(Float, nullable=True)
    aim_z = Column(Float, nullable=True)
    cast_time = Column(DateTime(timezone=True), nullable=True)
    position = Column(Geometry("POINT", srid=4326), nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    round = relationship("Round", back_populates="placements")
    player = relationship("Player", back_populates="placements")
    agent = relationship("Agent", back_populates="placements")


class RoundStat(Base):
    """Per-round facts derived from the raw GRID event feed by
    etl/backfill_round_stats.py: how the round ended, who drew first blood,
    who planted/defused, and each side's buy-phase economy.

    The `rounds` table only tracks side/winner/planted - everything the
    opening-duel, post-plant and economy analyzers need lives here.
    """

    __tablename__ = "round_stats"

    round_id = Column(String(100), primary_key=True)
    game_id = Column(String(100), ForeignKey("games.game_id"), nullable=False)
    match_id = Column(BigInteger, nullable=False)
    round_number = Column(Integer, nullable=False)

    # how the round ended (GRID team-won-round winType)
    win_type = Column(String(30), nullable=True)
    # winner_team_id already lives on `rounds`; denormalised here only for
    # self-contained analytics queries
    winner_team_id = Column(String(100), nullable=True)

    # opening duel / first blood (first opponent kill of the round)
    first_blood_killer_id = Column(String(100), nullable=True)
    first_blood_killer_team_id = Column(String(100), nullable=True)
    first_blood_victim_id = Column(String(100), nullable=True)
    first_blood_victim_team_id = Column(String(100), nullable=True)
    first_blood_weapon = Column(String(50), nullable=True)

    # spike post-plant state
    planter_team_id = Column(String(100), nullable=True)
    planter_player_id = Column(String(100), nullable=True)
    defuser_player_id = Column(String(100), nullable=True)

    # sides + buy-phase economy, snapshot at end of freezetime (post-buy)
    attacker_team_id = Column(String(100), nullable=True)
    defender_team_id = Column(String(100), nullable=True)
    attacker_money = Column(Integer, nullable=True)
    attacker_loadout = Column(Integer, nullable=True)
    attacker_networth = Column(Integer, nullable=True)
    defender_money = Column(Integer, nullable=True)
    defender_loadout = Column(Integer, nullable=True)
    defender_networth = Column(Integer, nullable=True)
    attacker_won = Column(Boolean, nullable=True)

    created_at = Column(DateTime(timezone=True), server_default=func.now())

    game = relationship("Game")


class PlayerGameStat(Base):
    """Final per-player stat line for one game (map), snapshotted from the
    last seriesState of the feed. Powers player career pages."""

    __tablename__ = "player_game_stats"

    game_id = Column(String(100), ForeignKey("games.game_id"), primary_key=True)
    player_id = Column(String(100), primary_key=True)
    match_id = Column(BigInteger, nullable=False, index=True)
    team_id = Column(String(100), nullable=True, index=True)
    kills = Column(Integer, default=0)
    deaths = Column(Integer, default=0)
    assists = Column(Integer, default=0)
    headshots = Column(Integer, default=0)
    damage_dealt = Column(Integer, default=0)
    damage_taken = Column(Integer, default=0)
    multikills = Column(Integer, default=0)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    game = relationship("Game")


class OperatorTendency(Base):
    __tablename__ = "operator_tendencies"

    tendency_id = Column(BigInteger, primary_key=True, autoincrement=True)
    round_id = Column(String(100), ForeignKey("rounds.round_id"), nullable=False)
    player_id = Column(String(100), ForeignKey("players.player_id"), nullable=False)
    agent_id = Column(String(50), ForeignKey("agents.agent_id"), nullable=False)
    bought_operator = Column(Boolean, default=False)
    position_x = Column(Float, nullable=True)
    position_y = Column(Float, nullable=True)
    position_z = Column(Float, nullable=True, default=0.0)
    aim_x = Column(Float, nullable=True)
    aim_y = Column(Float, nullable=True)
    aim_z = Column(Float, nullable=True)
    aggression_level = Column(Integer, default=1)  # 1=passive, 5=aggressive
    peek_type = Column(String(50), nullable=True)
    round_time_seconds = Column(Integer, nullable=True)
    outcome = Column(String(50), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    round = relationship("Round", back_populates="tendencies")
    player = relationship("Player", back_populates="tendencies")
    agent = relationship("Agent", back_populates="tendencies")