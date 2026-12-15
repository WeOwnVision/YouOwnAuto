// Updates the partner audit-node origin across:
//   - site-concierge/lib/origins.config.js
//   - site-concierge/carproof_concierge.hocon
//   - site-concierge/carproof_concierge.network.json
//   - site-concierge/agent-manifest.json
//
// Usage:
//   node tools/link_origins.mjs --local
//   node tools/link_origins.mjs https://carproof-audit-node.vercel.app

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PartnerCheck } from "./check_partner.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CONCIERGE_DIR = path.join(ROOT, "site-concierge");
const HOCON_PATH = path.join(CONCIERGE_DIR, "carproof_concierge.hocon");
const NET_JSON_PATH = path.join(CONCIERGE_DIR, "carproof_concierge.network.json");
const MANIFEST_PATH = path.join(CONCIERGE_DIR, "agent-manifest.json");
const ORIGINS_PATH = path.join(CONCIERGE_DIR, "lib", "origins.config.js");

const arg = process.argv[2];
if (!arg || arg === "--help" || arg === "-h") {
  console.log("Usage:\n  node tools/link_origins.mjs --local\n  node tools/link_origins.mjs https://<your-audit-node>.vercel.app");
  process.exit(arg ? 0 : 2);
}

const rawOrigin = arg === "--local" ? "http://localhost:8081" : arg;
const parsed = new URL(rawOrigin);
if (parsed.protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname)) {
  throw new Error("Non-local partner origins must use https://.");
}

const auditNodeOrigin = parsed.origin;
const auditNodePageUrl = `${auditNodeOrigin}/`;
const auditNodeNetworkUrl = `${auditNodeOrigin}/carproof_audit_node`;

// Check the deployed partner from the actual caller before changing any files.
if (process.argv.includes("--origin")) {
  const caller = new URL(process.argv[process.argv.indexOf("--origin")+1]);
  const production = u => u.protocol==="https:" && !PartnerCheck.LOOPBACK_HOSTS.includes(u.hostname)
    && !u.username && !u.password && !u.search && !u.hash && u.pathname==="/";
  if (!production(parsed) || !production(caller) || caller.origin===auditNodeOrigin)
    throw Error("Provide two distinct public HTTPS origins for the release check.");
  const status = await PartnerCheck.main([auditNodeNetworkUrl,"--origin",caller.origin],fetch,console.log);
  if (status) throw Error("The audit partner check failed. The project is unchanged.");
  const response=await fetch(auditNodeOrigin+"/agent-manifest.json",{redirect:"error",signal:AbortSignal.timeout(15000)});
  const manifest=await response.json();
  if (!["compare_drivetrain","batch_audit_vins"].every(tool=>manifest.actions?.agentTools?.includes(tool)))
    throw Error("The deployed audit partner needs the drivetrain actions. The project is unchanged.");
}

// 1. Write site-concierge/lib/origins.config.js
const originsSource = `// Generated/updated by tools/link_origins.mjs so .hocon, agent-manifest.json,
// frontend UI links, and tests stay synchronized across local and Vercel deploys.
export const ORIGINS = {
  auditNodeOrigin: ${JSON.stringify(auditNodeOrigin)},
  auditNodeNetworkUrl: ${JSON.stringify(auditNodeNetworkUrl)},
  auditNodePageUrl: ${JSON.stringify(auditNodePageUrl)},
};
`;
await writeFile(ORIGINS_PATH, originsSource, "utf8");

// 2. Update carproof_concierge.hocon and recompile carproof_concierge.network.json
const oldHocon = await readFile(HOCON_PATH, "utf8");
const urlRegex = /https?:\/\/[^"\s]+\/carproof_audit_node/g;
const newHocon = oldHocon.replace(urlRegex, auditNodeNetworkUrl);
await writeFile(HOCON_PATH, newHocon, "utf8");

const { parseHocon } = await import(pathToFileURL(path.join(CONCIERGE_DIR, "runtime", "hocon.js")).href);
const compiledConfig = parseHocon(newHocon.replace(/\r\n/g, "\n"));
await writeFile(NET_JSON_PATH, `${JSON.stringify(compiledConfig, null, 2)}\n`, "utf8");

// 3. Update agent-manifest.json
const manifest = JSON.parse(await readFile(MANIFEST_PATH, "utf8"));
manifest.allowed_peers = [auditNodeOrigin];
if (manifest.networks?.[0]) {
  manifest.networks[0].sample_queries = compiledConfig.metadata.sample_queries;
}
await writeFile(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

console.log(`Linked site-concierge -> ${auditNodeNetworkUrl}`);

