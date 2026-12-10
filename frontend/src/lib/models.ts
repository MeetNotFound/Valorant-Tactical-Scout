/**
 * Map GRID agent IDs (lowercase, e.g. "jett", "kay/o") to the exact
 * folder/file names used in public/models/Agents (e.g. "Jett", "KAYO").
 * Paths are case-accurate so they work on Linux (Docker) too.
 */

/**
 * The pack ships 20 agents natively + 3 more (neon, reyna, sage) whose idle
 * clips were pulled from D:\Hackathon\All animations and renamed to the
 * pack's <Agent>_Idle.glb convention. Anything else (deadlock, iso, miks,
 * tejo, veto, waylay, ...) has no GLB anywhere on disk, and requesting it
 * makes the dev server answer with index.html - which GLTFLoader then tries
 * to JSON.parse. Returning "" lets callers skip those agents cleanly.
 */
const AVAILABLE_AGENTS = new Set([
  "astra",
  "breach",
  "brimstone",
  "chamber",
  "clove",
  "cypher",
  "fade",
  "gekko",
  "harbor",
  "jett",
  "kay/o",
  "kayo",
  "killjoy",
  "neon",
  "omen",
  "phoenix",
  "raze",
  "reyna",
  "sage",
  "skye",
  "sova",
  "viper",
  "vyse",
  "yoru",
]);

const AGENT_FOLDER_OVERRIDES: Record<string, string> = {
  "kay/o": "KAYO",
  kayo: "KAYO",
};

function agentFolder(agentId: string): string {
  const id = (agentId || "").trim().toLowerCase();
  if (!id) return "";
  if (!AVAILABLE_AGENTS.has(id)) return "";
  const override = AGENT_FOLDER_OVERRIDES[id];
  if (override) return override;
  return id.charAt(0).toUpperCase() + id.slice(1);
}

export function agentIdlePath(agentId: string): string {
  const folder = agentFolder(agentId);
  return folder ? `/models/Agents/${folder}/${folder}_Idle.glb` : "";
}

export function agentWalkPath(agentId: string): string {
  const folder = agentFolder(agentId);
  return folder ? `/models/Agents/${folder}/${folder}_Walk_Forward.glb` : "";
}

/**
 * Only Chamber and Jett ship <Agent>_Aim_Operator.glb. Asking for any other
 * agent's aim clip 404s into index.html and GLTFLoader chokes on the HTML.
 */
const AIM_AVAILABLE = new Set(["chamber", "jett"]);

export function agentAimPath(agentId: string): string {
  const id = (agentId || "").trim().toLowerCase();
  if (!AIM_AVAILABLE.has(id)) return "";
  const folder = agentFolder(agentId);
  return folder ? `/models/Agents/${folder}/${folder}_Aim_Operator.glb` : "";
}
