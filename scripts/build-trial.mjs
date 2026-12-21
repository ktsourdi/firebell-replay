import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import ts from "typescript";

// HTML parsers normalize CRLF before checking an inline script's CSP hash.
const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8").replace(/\r\n?/g, "\n");
const dist = new URL("../dist/", import.meta.url);
mkdirSync(dist, { recursive: true });

// Both pages use the same local protocol. Compile only the named modules,
// in dependency order, with the compiler already used for the SDK.
function compile(file) {
  const name = basename(file);
  const { outputText } = ts.transpileModule(read(file), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  return `modules["./${name}"] = {};
((exports, require) => {
${outputText}
})(modules["./${name}"], id => modules[id]);`;
}

function build(name, page, files, bindings) {
  const script = `(() => {
"use strict";
const modules = Object.create(null);
${files.map(compile).join("\n")}
${bindings}
// Browser entry point
${read("trials/" + page + ".js")}
})();`;
  if (/<\/script/i.test(script)) throw new Error("Unexpected script end tag");
  const digest = createHash("sha256").update(script).digest("base64");
  const html = read("trials/" + page + ".html")
    .replace("<!-- LICENSE -->", () => "<!--\n" + read("LICENSE") + "\n-->")
    .replace("/* STYLES */", () => read("trials/browser.css"))
    .replace("HASH", digest)
    .replace("/* TRIAL */", () => script);
  writeFileSync(new URL(name, dist), html);
  console.log("dist/" + name);
}

const cases = { A: JSON.parse(read("trials/a.json")), B: JSON.parse(read("trials/b.json")) };
const protocol = "trials/protocol.mjs";
build("firebell-trial.html", "browser", ["evidence.ts", "app-logs.ts", "kit.ts", "monitor.ts", "incident.ts", "sdk.ts", protocol],
  `const { replayReport } = modules["./sdk.ts"];
const { roundsFor, toCsv } = modules["./protocol.mjs"];
const cases = ${JSON.stringify(cases).replaceAll("<", "\\u003c")};`);

build("firebell-results.html", "results", [protocol, "trials/summary.mjs"],
  `const { summarize, DuplicateSessionError } = modules["./summary.mjs"];
const { roundsFor, toCsv } = modules["./protocol.mjs"];`);
