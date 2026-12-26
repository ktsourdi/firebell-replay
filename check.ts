#!/usr/bin/env node
import { parseArgs } from "node:util";
import { CheckError, checkSignatures, clusters, formatCheck, identifyCluster, parseSignatures, summarize, type Cluster } from "./signature-check.ts";
import { readText } from "./stdin.ts";

const command = import.meta.filename.endsWith(".js") ? "firebell-check" : "node check.ts";
const usage = `${command} --cluster mainnet < failed.txt

Find out which transactions your system recorded as failed actually succeeded.
Pass one signature per line. This command contacts an RPC. It never sends a transaction.

  --cluster  mainnet, devnet or testnet. Uses the public Solana RPC.
  --json     Write the full result as JSON.

Set FIREBELL_RPC_URL to use your own RPC. Its URL is never printed.
Exit codes: 0 every lookup finished, 1 a lookup failed, 2 invalid input.`;

function options() {
  try {
    const { values } = parseArgs({
      options: { cluster: { type: "string" }, json: { type: "boolean" }, help: { type: "boolean" } },
    });
    const { cluster } = values;
    if (cluster !== undefined && !Object.hasOwn(clusters, cluster)) return null;
    return { ...values, cluster: cluster as Cluster | undefined };
  } catch {
    return null;
  }
}

async function run(): Promise<number> {
  const args = options();
  if (args?.help) {
    console.log(usage);
    return 0;
  }
  const custom = process.env.FIREBELL_RPC_URL;
  if (!args || (!args.cluster && !custom) || process.stdin.isTTY) {
    console.error(usage);
    return 2;
  }
  if (custom && !(URL.canParse(custom) && /^https?:$/.test(new URL(custom).protocol))) {
    throw new CheckError("FIREBELL_RPC_URL is not an http or https URL.");
  }
  let text;
  try {
    text = await readText();
  } catch {
    throw new CheckError("Could not read stdin. Pass UTF-8 text up to 1 MiB.");
  }
  const signatures = parseSignatures(text);
  const rpc = { url: custom || clusters[args.cluster!].url };
  let cluster;
  try {
    cluster = await identifyCluster(rpc);
  } catch (error) {
    console.error(`Could not reach the RPC (${error instanceof CheckError ? error.message : "unexpected error"}). No signatures were sent.`);
    return 1;
  }
  if (args.cluster && cluster !== args.cluster) {
    throw new CheckError(`The RPC is on ${cluster ?? "an unrecognized cluster"}, not ${args.cluster}. No signatures were sent.`);
  }
  const { results, problems } = await checkSignatures(signatures, rpc);
  const summary = summarize(results);
  console.log(args.json ? JSON.stringify({ version: 1, cluster, summary, results }, null, 2) : formatCheck(results, cluster));
  if (summary.lookup_failed) console.error(`${summary.lookup_failed} lookup${summary.lookup_failed === 1 ? "" : "s"} failed: ${problems.join(", ") || "an invalid RPC response"}.`);
  return summary.lookup_failed ? 1 : 0;
}

try {
  process.exitCode = await run();
} catch (error) {
  console.error(error instanceof CheckError ? error.message : "The check stopped on an unexpected error.");
  process.exitCode = 2;
}
