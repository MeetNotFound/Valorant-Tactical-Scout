"""Round win-probability model.

A regularized logistic regression over per-round features (economy gap,
first blood, spike plant, round number, map) trained once in a background
thread when the API starts, and retrained automatically whenever
``round_stats`` gains rows - so newly ingested data flows into predictions,
counterfactuals and insights with no manual step.

Design rules that keep the website fast:
- training never blocks startup or a request: ``/ml/*`` answers
  ``ready: false`` until the first fit lands;
- inference is a dot product over an in-memory vector (microseconds);
- the fingerprint check behind ``ensure_fresh`` is one cheap aggregate
  query, debounced to at most once a minute.

Logistic regression is deliberate: every prediction decomposes into one
number per feature (coefficient x standardized value), which is exactly
what the workspace panel shows as contribution bars and flips for the
counterfactual "what if first blood had gone the other way" rows.
"""

from __future__ import annotations

import logging
import threading
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from app.core.config import settings

logger = logging.getLogger("ml")

try:  # the app must boot (and CI must import) even without ML deps
    import numpy as np
    from sklearn.linear_model import LogisticRegression
    from sklearn.metrics import accuracy_score, roc_auc_score
    from sklearn.model_selection import train_test_split
    from sklearn.pipeline import Pipeline
    from sklearn.preprocessing import StandardScaler

    HAVE_SKLEARN = True
    _SKLEARN_ERR: Optional[str] = None
except Exception as exc:  # noqa: BLE001 - degrade, never crash
    HAVE_SKLEARN = False
    _SKLEARN_ERR = str(exc)

# Feature order the model is trained and served with.
FEATURE_KEYS = [
    "loadout_delta",
    "networth_delta",
    "round_number",
    "fb_adv",
    "planted",
]

FEATURE_LABELS = {
    "loadout_delta": "Economy gap (loadout)",
    "networth_delta": "Net worth gap",
    "round_number": "Round number",
    "fb_adv": "First blood",
    "planted": "Spike planted",
}

# Buy-tier thresholds - same numbers the historical sandbox endpoint uses.
FULL_BUY = 17000
FORCE_BUY = 7000

_state_lock = threading.Lock()
_state: Dict[str, Any] = {
    "model": None,          # fitted Pipeline(scaler, clf)
    "maps": [],             # training map order (sorted, first = reference)
    "metrics": {},          # auc / accuracy / n (holdout)
    "n_samples": 0,
    "fingerprint": None,    # round_stats aggregate at fit time
    "trained_at": None,     # ISO timestamp
    "retraining": False,
    "reason": "not trained yet",
    "last_fp_check": 0.0,
}


# --------------------------------------------------------------------------- #
# data fetch (sync, background thread only)
# --------------------------------------------------------------------------- #

def _sync_url() -> str:
    """Sync DSN derived from the async engine URL (psycopg2, no +asyncpg)."""
    url = settings.DATABASE_URL
    for prefix in ("postgresql+asyncpg://", "postgres+asyncpg://"):
        if url.startswith(prefix):
            url = url.replace(prefix, "postgresql://", 1)
            break
    if settings.DATABASE_SSL and "sslmode" not in url:
        url += ("&" if "?" in url else "?") + "sslmode=require"
    return url


def _fetch_training_rows() -> List[tuple]:
    import psycopg2

    conn = psycopg2.connect(_sync_url(), connect_timeout=10)
    try:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT rs.round_number,
                       rs.attacker_loadout, rs.defender_loadout,
                       rs.attacker_networth, rs.defender_networth,
                       rs.first_blood_killer_team_id, rs.attacker_team_id,
                       rs.planter_team_id, rs.attacker_won, g.map_id
                FROM round_stats rs
                JOIN games g ON g.game_id = rs.game_id
                WHERE rs.attacker_won IS NOT NULL
                  AND rs.attacker_loadout IS NOT NULL
                  AND rs.defender_loadout IS NOT NULL
                """
            )
            return cur.fetchall()
    finally:
        conn.close()


def _fingerprint() -> str:
    import psycopg2

    conn = psycopg2.connect(_sync_url(), connect_timeout=10)
    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT count(*), COALESCE(max(created_at)::text, '') FROM round_stats"
            )
            n, newest = cur.fetchone()
            return f"{n}:{newest}"
    finally:
        conn.close()


# --------------------------------------------------------------------------- #
# feature construction (shared by training, prediction, counterfactuals)
# --------------------------------------------------------------------------- #

def row_to_features(row: tuple) -> Dict[str, Any]:
    """round_stats row -> model feature dict (missing pieces fall neutral)."""
    (
        round_number,
        atk_loadout, def_loadout,
        atk_networth, def_networth,
        fb_killer, attacker_team,
        planter, _won, map_id,
    ) = row
    loadout_delta = (
        int(atk_loadout) - int(def_loadout)
        if atk_loadout is not None and def_loadout is not None
        else 0
    )
    networth_delta = (
        int(atk_networth or 0) - int(def_networth or 0)
    )
    if fb_killer is None or attacker_team is None:
        fb_adv = 0
    else:
        fb_adv = 1 if str(fb_killer) == str(attacker_team) else -1
    return {
        "loadout_delta": loadout_delta,
        "networth_delta": networth_delta,
        "round_number": int(round_number or 1),
        "fb_adv": fb_adv,
        "planted": 1 if planter is not None else 0,
        "map_id": map_id,
    }


def _vector(features: Dict[str, Any], maps: List[str]) -> "np.ndarray":
    """Feature dict -> row vector in training order (unknown map = reference)."""
    values = [
        float(features.get("loadout_delta", 0) or 0),
        float(features.get("networth_delta", 0) or 0),
        float(features.get("round_number", 1) or 1),
        float(features.get("fb_adv", 0) or 0),
        float(features.get("planted", 0) or 0),
    ]
    map_id = features.get("map_id")
    # one-hot over training maps, first map dropped as the reference level
    values.extend(1.0 if map_id == m else 0.0 for m in maps[1:])
    return np.asarray([values], dtype=float)


# --------------------------------------------------------------------------- #
# training lifecycle
# --------------------------------------------------------------------------- #

def start_training() -> None:
    """Kick a (re)fit on a daemon thread; safe to call repeatedly."""
    if not HAVE_SKLEARN:
        with _state_lock:
            _state["reason"] = f"scikit-learn unavailable: {_SKLEARN_ERR}"
        return
    with _state_lock:
        if _state["retraining"]:
            return
        _state["retraining"] = True
        _state["reason"] = "training"
    threading.Thread(target=_train_safe, daemon=True, name="ml-train").start()


def _train_safe() -> None:
    try:
        _fit()
    except Exception as exc:  # noqa: BLE001 - report through status()
        logger.exception("ML training failed")
        with _state_lock:
            _state["retraining"] = False
            _state["reason"] = f"training failed: {exc}"


def _fit() -> None:
    t0 = time.time()
    rows = _fetch_training_rows()
    if len(rows) < 500:
        raise RuntimeError(f"only {len(rows)} labeled rounds; need >= 500")

    maps = sorted({str(r[9]) for r in rows if r[9]})
    y = np.asarray([1 if r[8] is True else 0 for r in rows], dtype=int)
    X = np.vstack([_vector(row_to_features(r), maps) for r in rows])

    # honest model card: fit on 75%, score the held-out 25%, then refit on
    # everything so the deployed model uses every round available.
    Xtr, Xte, ytr, yte = train_test_split(
        X, y, test_size=0.25, random_state=42, stratify=y
    )
    probe = _new_pipeline()
    probe.fit(Xtr, ytr)
    proba = probe.predict_proba(Xte)[:, 1]
    auc = float(roc_auc_score(yte, proba))
    acc = float(accuracy_score(yte, (proba >= 0.5).astype(int)))

    model = _new_pipeline()
    model.fit(X, y)
    fingerprint = _fingerprint()

    with _state_lock:
        _state.update(
            model=model,
            maps=maps,
            metrics={"auc": auc, "accuracy": acc},
            n_samples=int(len(rows)),
            fingerprint=fingerprint,
            trained_at=datetime.now(timezone.utc).isoformat(timespec="seconds"),
            retraining=False,
            reason=None,
        )
    logger.info(
        "ML model ready: %d rounds, holdout AUC %.3f, acc %.3f (%.1fs)",
        len(rows), auc, acc, time.time() - t0,
    )


def _new_pipeline() -> "Pipeline":
    return Pipeline(
        steps=[
            ("scaler", StandardScaler()),
            (
                "clf",
                LogisticRegression(max_iter=1000, C=1.0),
            ),
        ]
    )


def ensure_fresh() -> None:
    """Retrain automatically when round_stats changed (debounced 60s)."""
    if not HAVE_SKLEARN:
        return
    with _state_lock:
        if _state["retraining"]:
            return
        now = time.time()
        if now - _state["last_fp_check"] < 60:
            return
        _state["last_fp_check"] = now
        trained_fp = _state["fingerprint"]
    if trained_fp is None:
        return  # initial training already queued at startup
    try:
        current = _fingerprint()
    except Exception:  # noqa: BLE001 - DB blips must not break requests
        logger.exception("ML fingerprint check failed")
        return
    if current != trained_fp:
        logger.info("round_stats changed (%s -> %s); retraining", trained_fp, current)
        start_training()


# --------------------------------------------------------------------------- #
# serving
# --------------------------------------------------------------------------- #

def status() -> Dict[str, Any]:
    with _state_lock:
        ready = _state["model"] is not None
        return {
            "ready": ready,
            "retraining": _state["retraining"],
            "reason": None if ready else _state["reason"],
            "n_samples": _state["n_samples"] or None,
            "auc": _state["metrics"].get("auc"),
            "accuracy": _state["metrics"].get("accuracy"),
            "trained_at": _state["trained_at"],
            "fingerprint": _state["fingerprint"],
        }


def _snapshot() -> Optional[tuple]:
    with _state_lock:
        if _state["model"] is None:
            return None
        return _state["model"], list(_state["maps"])


def predict(features: Dict[str, Any]) -> Optional[float]:
    """P(attacker wins the round) under the given features, or None."""
    snap = _snapshot()
    if snap is None:
        return None
    model, maps = snap
    return float(model.predict_proba(_vector(features, maps))[0, 1])


def contributions(features: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Per-feature push on the baseline probability, in percentage points.

    ``pp`` is the change in P(attacker) if that feature sat at its training
    mean instead of the round's actual value - so the bars sum (approximately)
    to the baseline's distance from the mean-rate prediction.
    """
    snap = _snapshot()
    if snap is None:
        return []
    model, maps = snap
    scaler = model.named_steps["scaler"]
    clf = model.named_steps["clf"]

    z = scaler.transform(_vector(features, maps))[0]
    logodds = float(clf.intercept_[0] + clf.coef_[0] @ z)
    base = 1.0 / (1.0 + np.exp(-logodds))

    out: List[Dict[str, Any]] = []
    for i, key in enumerate(FEATURE_KEYS):
        without = logodds - float(clf.coef_[0][i] * z[i])
        p_without = 1.0 / (1.0 + np.exp(-without))
        raw = features.get(key, 0)
        out.append(
            {
                "key": key,
                "label": FEATURE_LABELS[key],
                "value": float(raw or 0),
                "pp": (base - p_without) * 100.0,
            }
        )
    # maps are one block: report the single most active map dummy
    map_base = len(FEATURE_KEYS)
    map_i = max(range(len(maps[1:])), key=lambda j: abs(float(clf.coef_[0][map_base + j] * z[map_base + j]))) if len(maps) > 1 else None
    if map_i is not None and abs(float(clf.coef_[0][map_base + map_i] * z[map_base + map_i])) > 1e-9:
        without = logodds - float(clf.coef_[0][map_base + map_i] * z[map_base + map_i])
        p_without = 1.0 / (1.0 + np.exp(-without))
        out.append(
            {
                "key": f"map_{maps[map_i + 1]}",
                "label": f"Map · {maps[map_i + 1].title()}",
                "value": 1.0,
                "pp": (base - p_without) * 100.0,
            }
        )
    out.sort(key=lambda c: abs(c["pp"]), reverse=True)
    return out[:5]


def counterfactuals(features: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Flip one decision at a time and report the swing in P(attacker)."""
    base = predict(features)
    if base is None:
        return []
    out: List[Dict[str, Any]] = []

    def add(key: str, label: str, mutate: Dict[str, Any]) -> None:
        variant = dict(features)
        variant.update(mutate)
        p = predict(variant)
        if p is None:
            return
        out.append(
            {
                "key": key,
                "label": label,
                "p": p,
                "delta_pp": (p - base) * 100.0,
            }
        )

    fb = int(features.get("fb_adv", 0) or 0)
    if fb != 0:
        add("fb_flip", "First blood the other way", {"fb_adv": -fb})
        add("fb_erase", "No first blood at all", {"fb_adv": 0})
    loadout = int(features.get("loadout_delta", 0) or 0)
    if loadout != 0:
        add("even_buy", "Even buy (loadout gap = 0)", {"loadout_delta": 0})
    if int(features.get("planted", 0) or 0) == 0:
        add("plant", "If the spike had gone down", {"planted": 1})
    else:
        add("no_plant", "If the plant had been denied", {"planted": 0})

    out.sort(key=lambda c: abs(c["delta_pp"]), reverse=True)
    return out[:4]
