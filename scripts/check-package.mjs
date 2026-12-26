import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// A clean consumer catches broken export paths, missing declarations and accidental
// reliance on the checkout's source files or development dependencies.
const cwd = mkdtempSync(join(tmpdir(), "firebell-consumer-"));
const options = { cwd, stdio: "inherit" };
const npm = (args, opts) => process.env.npm_execpath
  ? execFileSync(process.execPath, [process.env.npm_execpath, ...args], opts)
  : execFileSync("npm", args, opts);
try {
  npm(["pack", "--pack-destination", cwd], { stdio: "inherit" });
  const [tarball] = readdirSync(cwd);
  writeFileSync(join(cwd, "package.json"), '{"type":"module","private":true}');
  npm(["install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund", "./" + tarball], options);
  writeFileSync(join(cwd, "app.ts"), `
    import { createKitAttempt, inspectAppLogs, replayReport, type ReplayReport, type AppLog, type AttemptReport } from "@ktsourdi/firebell-replay";
    import { createAttemptMonitor, toSpanEvent, type MonitorNotice } from "@ktsourdi/firebell-replay";
    import { replayIncident, generateRegressionTest, type IncidentRow } from "@ktsourdi/firebell-replay";
    import inputSchema from "@ktsourdi/firebell-replay/schemas/v2/input.json" with { type: "json" };
    import outputSchema from "@ktsourdi/firebell-replay/schemas/v2/output.json" with { type: "json" };
    import v1Schema from "@ktsourdi/firebell-replay/schemas/v1/output.json" with { type: "json" };
    const attempt = createKitAttempt("a");
    attempt.rpcAccepted();
    const logs: readonly AppLog[] = attempt.snapshot();
    const [report]: AttemptReport[] = inspectAppLogs(logs);
    if (report.code !== "unknown" || report.evidence[0].index !== 0) throw Error("Unexpected report");
    const result: ReplayReport = replayReport(logs);
    if (inputSchema.type !== "array" || outputSchema.properties.version.const !== result.version ||
        result.attempts[0].code !== report.code) throw Error("Invalid v2 package");
    if (v1Schema.properties.version.const !== 1) throw Error("Missing v1 schema");
    const lost = createKitAttempt("6f1c2b9e-4d3a-4c58-9b7e-2a1d0f8e5c34");
    lost.sendUncertain();
    if (inspectAppLogs(lost.snapshot())[0].code !== "unknown") throw Error("Lost send response resolved");
    const notices: MonitorNotice[] = [];
    const rows: IncidentRow[] = [];
    const monitor = createAttemptMonitor("demo", { onNotice: n => notices.push(n), onObservation: r => rows.push(r) });
    monitor.rpcAccepted();
    monitor.deadlineReached();
    if (notices.length !== 1 || toSpanEvent(notices[0]).attributes["firebell.code"] !== "unknown")
      throw Error("Missing monitor notice");
    if (replayIncident(rows).notices[0].trigger !== "deadline_reached" ||
        !generateRegressionTest(rows).includes("@ktsourdi/firebell-replay")) throw Error("Regression API missing");
    const connectionAttempt = createAttemptMonitor("web3", { onNotice() {} });
    connectionAttempt.blockhash({ lastValidBlockHeight: 20 });
    connectionAttempt.rpcAccepted();
    connectionAttempt.blockHeight(21, "finalized");
    const single = Promise.resolve({ context: { slot: 2n }, value: null });
    const reply = await connectionAttempt.watchStatus(single, true);
    if (reply.context.slot !== 2n || replayIncident(connectionAttempt.snapshot()).notices[1].trigger !== "history_miss")
      throw Error("Single-status response lost");
    if (false) {
      // @ts-expect-error a confirmation receipt lacks the status fields
      await monitor.watchStatus(Promise.resolve({ value: { err: null } }), true);
      // @ts-expect-error SDK status properties are read-only
      monitor.stopped = true;
    }
    // @ts-expect-error a confirmation needs an execution result
    const invalid: AppLog = { event: "confirmed", attemptId: "a", elapsedMs: 2 };
  `);
  execFileSync(process.execPath, [resolve("node_modules/typescript/bin/tsc"), "--noEmit",
    "--module", "nodenext", "--target", "es2023", "--strict", "app.ts"], options);
  execFileSync(process.execPath, ["app.ts"], options);
  const sdk = join(cwd, "node_modules/@ktsourdi/firebell-replay");
  execFileSync(process.execPath, [join(sdk, "dist/check.js"), "--help"], options);
  const bin = process.platform === "win32" ? [process.execPath, join(sdk, "dist/regression.js")]
    : [join(cwd, "node_modules/.bin/firebell-regression")];
  execFileSync(bin[0], [...bin.slice(1), "retry.test.mjs"], {
    cwd, input: readFileSync(join(sdk, "examples/incident.json")), stdio: ["pipe", "inherit", "inherit"],
  });
  execFileSync(process.execPath, ["--test", "retry.test.mjs"], options);
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
