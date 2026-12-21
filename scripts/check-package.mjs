import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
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
    import inputSchema from "@ktsourdi/firebell-replay/schemas/v1/input.json" with { type: "json" };
    import outputSchema from "@ktsourdi/firebell-replay/schemas/v1/output.json" with { type: "json" };
    const attempt = createKitAttempt("a");
    attempt.rpcAccepted();
    const logs: readonly AppLog[] = attempt.snapshot();
    const [report]: AttemptReport[] = inspectAppLogs(logs);
    if (report.code !== "unknown" || report.evidence[0].index !== 0) throw Error("Unexpected report");
    const result: ReplayReport = replayReport(logs);
    if (inputSchema.type !== "array" || outputSchema.properties.version.const !== result.version ||
        result.attempts[0].code !== report.code) throw Error("Invalid v1 package");
    const notices: MonitorNotice[] = [];
    const monitor = createAttemptMonitor("demo", { onNotice: n => notices.push(n) });
    monitor.rpcAccepted();
    monitor.deadlineReached();
    if (notices.length !== 1 || toSpanEvent(notices[0]).attributes["firebell.code"] !== "unknown")
      throw Error("Missing monitor notice");
    if (false) {
      // @ts-expect-error SDK status properties are read-only
      monitor.stopped = true;
    }
    // @ts-expect-error a confirmation needs an execution result
    const invalid: AppLog = { event: "confirmed", attemptId: "a", elapsedMs: 2 };
  `);
  execFileSync(process.execPath, [resolve("node_modules/typescript/bin/tsc"), "--noEmit",
    "--module", "nodenext", "--target", "es2023", "--strict", "app.ts"], options);
  execFileSync(process.execPath, ["app.ts"], options);
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
