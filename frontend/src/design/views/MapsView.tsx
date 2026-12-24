import React from "react";
import { mapImage } from "@/lib/images";
import { pct, titleCase } from "../data";
import { ViewProps } from "./props";

const MapsView: React.FC<ViewProps> = ({ data, query, onOpen }) => {
  const q = query.trim().toLowerCase();
  const rows = data.mapStats.filter(
    (m) =>
      !q ||
      m.name.toLowerCase().includes(q) ||
      m.map_id.toLowerCase().includes(q)
  );
  const played = rows.reduce((n, m) => n + m.games, 0);

  return (
    <section className="view" data-view="maps" aria-label="Map pool">
      <div className="view-head rv">
        <div>
          <h2>Side splits by map</h2>
          <p className="muted">
            Attack/defense round splits across the whole dataset.
          </p>
        </div>
        <span className="tag">
          {rows.length} maps · {played} played
        </span>
      </div>
      <div className="map-grid rv">
        {rows.map((m) => {
          const atk = m.atk_win_rate ?? 0;
          const def = m.def_win_rate ?? 0;
          return (
            <button
              className="map-card"
              type="button"
              key={m.map_id}
              onClick={() => onOpen({ kind: "map", stat: m })}
            >
              <span className="map-top">
                <span className="map-title">
                  {mapImage(m.map_id) && (
                    <img
                      className="map-ico"
                      src={mapImage(m.map_id)!}
                      alt=""
                      loading="lazy"
                      onError={(e) => {
                        e.currentTarget.style.display = "none";
                      }}
                    />
                  )}
                  <span className="map-name">{titleCase(m.name)}</span>
                </span>
                <span className="tag">{m.games} maps</span>
              </span>
              <span className="map-metric">
                <span className="metric-value num">
                  {Math.round(atk * 100)}
                  <span className="unit">%</span>
                </span>
                <span className="metric-label">atk win</span>
              </span>
              <span className="side-bars">
                <span className="side">
                  <span>ATK</span>
                  <span className="bar slim">
                    <span style={{ width: `${Math.round(atk * 100)}%` }} />
                  </span>
                  <span>{pct(m.atk_win_rate)}</span>
                </span>
                <span className="side">
                  <span>DEF</span>
                  <span className="bar slim">
                    <span style={{ width: `${Math.round(def * 100)}%` }} />
                  </span>
                  <span>{pct(m.def_win_rate)}</span>
                </span>
              </span>
            </button>
          );
        })}
      </div>
      {!rows.length && (
        <div className="empty-note">
          <strong>No maps match your search</strong>
          <span>Try another map name, or clear the search field.</span>
        </div>
      )}
    </section>
  );
};

export default MapsView;
