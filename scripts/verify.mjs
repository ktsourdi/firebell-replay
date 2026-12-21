import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const skill = join(root, "dist/firebell-triage");
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 24 || (major === 24 && minor < 2)) {
  throw new Error("Firebell verification requires Node.js 24.2 or newer.");
}

for (const dir of [".", "integration/kit"]) {
  const { devDependencies } = JSON.parse(readFileSync(join(root, dir, "package.json"), "utf8"));
  for (const name of Object.keys(devDependencies)) {
    if (!existsSync(join(root, dir, "node_modules", name, "package.json"))) {
      throw new Error(`Missing ${name}. Run npm ci --ignore-scripts in ${dir} before verification.`);
    }
  }
}

// npm run supplies the CLI path, avoiding shell-specific lookup of npm.cmd.
const env = {
  ...process.env,
  npm_config_offline: "true",
  npm_config_audit: "false",
  npm_config_fund: "false",
  npm_config_update_notifier: "false",
};
if (!env.npm_execpath && process.platform === "win32") {
  env.npm_execpath = join(dirname(process.execPath), "node_modules/npm/bin/npm-cli.js");
}
const options = { cwd: root, env, stdio: "inherit" };
const node = (...args) => execFileSync(process.execPath, args, options);
const npm = (...args) => env.npm_execpath
  ? node(env.npm_execpath, ...args)
  : execFileSync("npm", args, options);

function report(cwd, cli, sample) {
  return execFileSync(process.execPath, [cli], {
    cwd, env, encoding: "utf8", stdio: ["pipe", "pipe", "inherit"],
    input: readFileSync(join(cwd, sample)),
  });
}

console.log("Checking core tests and offline examples");
// Expand both patterns here so the command works without shell globbing.
const tests = [".", "trials"].flatMap(dir => readdirSync(join(root, dir))
  .filter(name => name.endsWith(".test.ts")).sort().map(name => join(dir, name)));
node("--test", ...tests);
for (const file of ["replay.ts", "example-app.ts", "example-kit.ts", "example-monitor.ts"]) node(file);

console.log("Checking the portable skill against the checkout");
node("scripts/build-skill.mjs");
for (const name of ["input", "output"]) {
  assert.equal(
    readFileSync(join(skill, `references/${name}.schema.json`), "utf8"),
    readFileSync(join(root, `schemas/v1/${name}.json`), "utf8"),
    `Portable ${name} schema differs from the checkout.`,
  );
}
const portable = report(skill, "scripts/cli.ts", "references/attempts.json");
const expected = readFileSync(join(skill, "references/report.json"), "utf8").replaceAll("\r\n", "\n");
assert.equal(portable, expected, "Portable report differs from the example.");
assert.equal(portable, report(root, "cli.ts", "examples/attempts.json"), "CLI reports differ.");

console.log("Checking types, schemas, browser trial and packed SDK");
npm("run", "typecheck");
npm("run", "test:schemas");
npm("run", "test:trial");
node("scripts/check-package.mjs");

console.log("Checking the isolated Solana Kit integration");
node("node_modules/typescript/bin/tsc", "--project", "integration/kit/tsconfig.json");
npm("--prefix", "integration/kit", "test");
console.log("Firebell verification passed.");
