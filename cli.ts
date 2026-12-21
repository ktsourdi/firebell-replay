import { replayReport } from "./sdk.ts";
import { readJson } from "./stdin.ts";

const usage = "Pass a nonempty JSON array of normalized Firebell events on stdin (up to 1 MiB).";

async function run() {
  if (process.argv.length !== 2) throw new Error();
  console.log(JSON.stringify(replayReport(await readJson()), null, 2));
}

try {
  await run();
} catch (error) {
  // JSON.parse can include private input in its message. Emit only known validation errors.
  const reason = error instanceof TypeError && /^Invalid app log at index [0-9]+\.$/.test(error.message)
    ? error.message
    : usage;
  console.error(reason);
  process.exitCode = 2;
}
