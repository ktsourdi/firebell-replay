#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import { generateRegressionTest } from "./incident.ts";
import { readJson } from "./stdin.ts";

const args = process.argv.slice(2);
const installed = import.meta.filename.endsWith(".js");
const usage = installed
  ? "firebell-regression name.test.mjs < incident.json"
  : "node regression.ts [--package] name.test.mjs < incident.json";
if (args.length === 1 && args[0] === "--help") {
  console.log(usage);
  console.log("Write a new test in the current folder. Review it, then run node --test name.test.mjs.");
  if (!installed) console.log("Use --package to import the installed SDK instead of ./sdk.ts.");
  process.exit(0);
}
const usePackage = args[0] === "--package";
if (usePackage) args.shift();

try {
  if (args.length !== 1 || !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*\.test\.mjs$/.test(args[0])) throw new Error();
  const input = await readJson();
  const source = generateRegressionTest(input, installed || usePackage ? "package" : "checkout");
  writeFileSync(args[0], source, { flag: "wx", mode: 0o600 });
  console.error("Created test. Review expected notices and outcomes before committing.");
} catch (error) {
  // Never include an untrusted JSON fragment, filename or stack trace.
  if (error instanceof TypeError && /^Invalid incident row at index [0-9]+\.$/.test(error.message)) {
    console.error(error.message);
  } else if (error instanceof Error && "code" in error && error.code === "EEXIST") {
    console.error("Test file already exists. Choose a new name.");
  } else if (error instanceof Error && "syscall" in error) {
    console.error("Could not read the input or write the test in this folder.");
  } else {
    console.error(usage);
    console.error("Use 1 to 1024 incident rows (1 MiB, up to 128 retained v1 rows per attempt).");
  }
  process.exitCode = 2;
}
