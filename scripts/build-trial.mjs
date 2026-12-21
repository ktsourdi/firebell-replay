import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import ts from "typescript";

// HTML parsers normalize CRLF before checking an inline script's CSP hash.
const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8").replace(/\r\n?/g, "\n");

// The same SDK runs on the participant's machine. Compile only these modules,
// in dependency order, with the compiler already used for the SDK.
function compile(file) {
  const { outputText } = ts.transpileModule(read(file), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  return `modules["./${file}"] = {};
((exports, require) => {
${outputText}
})(modules["./${file}"], id => modules[id]);`;
}

const modules = ["evidence.ts", "app-logs.ts", "kit.ts", "sdk.ts", "trials/protocol.mjs"];
const cases = { A: JSON.parse(read("trials/a.json")), B: JSON.parse(read("trials/b.json")) };
const script = `(() => {
"use strict";
const modules = Object.create(null);
${modules.map(compile).join("\n")}
const { replayReport } = modules["./sdk.ts"];
const { roundsFor, toCsv } = modules["./trials/protocol.mjs"];
const cases = ${JSON.stringify(cases).replaceAll("<", "\\u003c")};
// Browser entry point
${read("trials/browser.js")}
})();`;
if (/<\/script/i.test(script)) throw new Error("Unexpected script end tag");
const digest = createHash("sha256").update(script).digest("base64");
const html = read("trials/browser.html")
  .replace("<!-- LICENSE -->", () => "<!--\n" + read("LICENSE") + "\n-->")
  .replace("/* STYLES */", () => read("trials/browser.css"))
  .replace("HASH", digest)
  .replace("/* TRIAL */", () => script);
const dist = new URL("../dist/", import.meta.url);
mkdirSync(dist, { recursive: true });
writeFileSync(new URL("firebell-trial.html", dist), html);
console.log("dist/firebell-trial.html");
