// npm run acceptance — runs the four acceptance suites in order and reports each (it does not stop at the first
// failure). Needs a production build (`npm run build`). Every browser run uses temp databases under os.tmpdir() and
// the local mock Anthropic API; ./data is never opened and port 3000 is never used.
//   acceptance:visual  node scripts/acceptance/capture.mjs --scenario observed --out test-results/after (spec §6.1)
//   acceptance:flow    node scripts/acceptance/research-to-call.mjs                                    (spec §6.3)
//   acceptance:sop     node scripts/acceptance/sop.mjs                                                 (spec §6.4)
//   acceptance:data    vitest run tests/acceptance-data                                                (spec §6.2)
import { spawnSync } from "node:child_process";
import { ROOT } from "../lib/server.mjs";

const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const suites = ["acceptance:visual", "acceptance:flow", "acceptance:sop", "acceptance:data"];
const results = [];
for (const s of suites) {
  console.log(`\n>>> npm run ${s}`);
  const t0 = Date.now();
  const r = spawnSync(npm, ["run", s], { cwd: ROOT, stdio: "inherit", shell: process.platform === "win32" });
  results.push({ suite: s, ok: r.status === 0, seconds: Math.round((Date.now() - t0) / 1000) });
}
console.log("\nAcceptance summary:");
for (const r of results) console.log(`  ${r.ok ? "PASS" : "FAIL"}  ${r.suite} (${r.seconds}s)`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
