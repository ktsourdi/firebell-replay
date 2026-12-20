import { inspectAppLogs } from "./sdk.ts";

const usage = "Pass a nonempty JSON array of normalized Firebell events on stdin (up to 1 MiB).";

async function run() {
  if (process.argv.length !== 2 || process.stdin.isTTY) throw new Error();
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 1024 * 1024) throw new RangeError();
    chunks.push(chunk);
  }
  const input: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  const attempts = inspectAppLogs(input);
  if (!attempts.length) throw new Error();
  console.log(JSON.stringify({ version: 1, attempts }, null, 2));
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
