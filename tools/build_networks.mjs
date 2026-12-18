// Compiles and validates each site's .hocon (the source of truth) into .network.json,
// discovery files, and action-bridge files using Cognizant's official build_network.mjs.
//
// Usage:
//   node tools/build_networks.mjs
//   node tools/build_networks.mjs --check
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const VALIDATOR = path.join(ROOT, "tools", "agentify", "scripts", "build_network.mjs");
const SITES = [
  { dir: "site-concierge", network: "carproof_concierge" },
  { dir: "site-audit-node", network: "carproof_audit_node" },
];

export async function buildNetworks({ check = false } = {}) {
  for (const site of SITES) {
    const base = path.join(ROOT, site.dir);
    const hoconPath = path.join(base, `${site.network}.hocon`);
    const manifestPath = path.join(base, "agent-manifest.json");
    const runtimeDir = path.join(base, "runtime");

    if (!check) {
      const { parseHocon } = await import(pathToFileURL(path.join(runtimeDir, "hocon.js")).href);
      const hocon = (await readFile(hoconPath, "utf8")).replace(/\r\n/g, "\n");
      const config = parseHocon(hocon);
      const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
      const entry = manifest.networks?.find((n) => n.name === site.network);
      if (entry) {
        entry.sample_queries = config.metadata.sample_queries;
        entry.description = config.metadata.description;
      }
      await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
    }

    const args = [VALIDATOR, hoconPath, "--manifest", manifestPath, "--runtime", runtimeDir];
    if (check) args.push("--check");
    execFileSync(process.execPath, args, { cwd: ROOT, stdio: "inherit" });
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = new Set(process.argv.slice(2));
  const check = args.has("--check");
  for (const arg of args) {
    if (arg !== "--check") {
      console.error(`Unexpected argument: ${arg}`);
      process.exit(2);
    }
  }
  await buildNetworks({ check });
}
