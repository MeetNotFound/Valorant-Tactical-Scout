/**
 * Map GRID agent IDs (lowercase, e.g. "jett", "kay/o") to the exact
 * folder/file names used in public/models/Agents (e.g. "Jett", "KAYO").
 * Paths are case-accurate so they work on Linux (Docker) too.
 */

/**
 * Every agent in the dataset has Idle + Walk_Forward GLBs on disk now, so
 * this list is the full roster. It still exists as an allow-list because
 * agentFolder() must return "" for anything without files: the dev server
 * answers a missing .glb with index.html, and GLTFLoader then tries to
 * JSON.parse the HTML. Keep this in sync with public/models/Agents - add an
 * id here only once its folder and both clips exist, never before.
 *
 * Four clips were derived from D:\Hackathon\All animations and renamed to the
 * pack's <Agent>_<Clip>.glb convention: neon (idle + walk), reyna (idle) and
 * sage (idle). Everything else came from the model pack.
 */
const AVAILABLE_AGENTS = new Set([
  "astra",
  "breach",
  "brimstone",
  "chamber",
  "clove",
  "cypher",
  "deadlock",
  "fade",
  "gekko",
  "harbor",
  "iso",
  "jett",
  "kay/o",
  "kayo",
  "killjoy",
  "miks",
  "neon",
  "omen",
  "phoenix",
  "raze",
  "reyna",
  "sage",
  "skye",
  "sova",
  "tejo",
  "veto",
  "viper",
  "vyse",
  "waylay",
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
