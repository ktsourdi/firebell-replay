import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// A clean consumer catches broken export paths, missing declarations and accidental
// reliance on the checkout's source files or development dependencies.
const cwd = mkdtempSync(join(tmpdir(), "firebell-consumer-"));
const options = { cwd, stdio: "inherit" };
try {
  execFileSync("npm", ["pack", "--pack-destination", cwd], { stdio: "inherit" });
  const [tarball] = readdirSync(cwd);
  writeFileSync(join(cwd, "package.json"), '{"type":"module","private":true}');
  execFileSync("npm", ["install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund", "./" + tarball], options);
  writeFileSync(join(cwd, "app.ts"), `
    import { createKitAttempt, inspectAppLogs, type AppLog, type AttemptReport } from "@ktsourdi/firebell-replay";
    const attempt = createKitAttempt("a");
    attempt.rpcAccepted();
    const logs: readonly AppLog[] = attempt.snapshot();
    const [report]: AttemptReport[] = inspectAppLogs(logs);
    if (report.code !== "unknown" || report.evidence[0].index !== 0) throw Error("Unexpected report");
    // @ts-expect-error a confirmation needs an execution result
    const invalid: AppLog = { event: "confirmed", attemptId: "a", elapsedMs: 2 };
  `);
  execFileSync(process.execPath, [resolve("node_modules/typescript/bin/tsc"), "--noEmit",
    "--module", "nodenext", "--target", "es2023", "--strict", "app.ts"], options);
  execFileSync(process.execPath, ["app.ts"], options);
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
