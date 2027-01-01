import { execFileSync } from "node:child_process";

const preset = process.argv[2] ?? "steady-state";
const composeFile = "infra/docker-compose.yml";
const simBaseUrl = process.env.SIM_BASE_URL ?? "http://127.0.0.1:8085";

function compose(args) {
  execFileSync("docker", ["compose", "-f", composeFile, ...args], {
    stdio: "inherit",
    env: process.env,
  });
}

async function fetchJson(url, options) {
  const res = await fetch(url, options);
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${url}: ${text}`);
  }
  return text ? JSON.parse(text) : {};
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  let exitCode = 1;
  try {
    console.log(`[verify] Booting fresh headless stack for preset '${preset}'...`);
    compose(["down", "-v", "--remove-orphans"]);
    compose(["up", "--build", "-d", "--wait"]);

    console.log(`[verify] Starting simulation run for preset '${preset}'...`);
    const started = await fetchJson(`${simBaseUrl}/v1/sim/runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ preset }),
    });
    const runId = started.run_id;
    console.log(`[verify] Run started: ${runId}`);

    let run = started;
    const deadline = Date.now() + 120_000;
    while (run.status === "RUNNING") {
      if (Date.now() > deadline) {
        throw new Error(`Timed out waiting for run ${runId} to finish.`);
      }
      await sleep(500);
      run = await fetchJson(`${simBaseUrl}/v1/sim/runs/${runId}`);
    }
    console.log(`[verify] Run status=${run.status} counters=${JSON.stringify(run.counters)}`);

    console.log("[verify] Triggering settlement netting...");
    const settlement = await fetchJson(`${simBaseUrl}/v1/sim/actions/settlement`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    console.log(
      `[verify] Settlement batches_created=${settlement.batches_created} ` +
        `skipped_payout_hold=${settlement.skipped_payout_hold} ` +
        `skipped_below_threshold=${settlement.skipped_below_threshold}`,
    );

    console.log("[verify] Verifying ground-truth parity against audit-monitor-service...");
    const report = await fetchJson(`${simBaseUrl}/v1/sim/runs/${runId}/verify`, {
      method: "POST",
    });
    console.log(JSON.stringify(report, null, 2));

    if (!report.matched) {
      throw new Error(`Ground-truth parity FAILED for preset '${preset}'.`);
    }
    console.log(`[verify] PASSED: exact minor-unit ground-truth parity for '${preset}'.`);
    exitCode = 0;
  } catch (err) {
    console.error("[verify] FAILED:", err);
    exitCode = 1;
  } finally {
    try {
      compose(["down", "-v", "--remove-orphans"]);
    } catch {
      // Ignore teardown errors during cleanup.
    }
  }
  process.exit(exitCode);
}

void main();
