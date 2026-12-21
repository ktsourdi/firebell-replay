import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { loadRecipe, recipes } from "../cookbook/recipes.ts";
import { generateRegressionTest } from "../sdk.ts";

const read = file => readFileSync(new URL("../" + file, import.meta.url), "utf8").replace(/\r\n?/g, "\n");
const dist = new URL("../dist/", import.meta.url);
mkdirSync(dist, { recursive: true });

// All decisions and citations come from the same prefix replays as the CLI.
// Only reviewed fixtures enter the page. It accepts no external incident data.
const cases = recipes.map(recipe => {
  const data = loadRecipe(recipe);
  const test = recipe.id === "wallet" ? null : generateRegressionTest(JSON.parse(data.raw), "checkout");
  return { ...data, test };
});
const script = `"use strict";
const cases = ${JSON.stringify(cases).replaceAll("<", "\\u003c")};
${read("cookbook/viewer.js")}`;
const css = read("cookbook/viewer.css");
if (/<\/script/i.test(script) || /<\/style/i.test(css)) throw Error("Unexpected HTML end tag.");
const hash = text => createHash("sha256").update(text).digest("base64");
const html = read("cookbook/viewer.html")
  .replace("SCRIPT_HASH", hash(script))
  .replace("STYLE_HASH", hash(css))
  .replace("<!-- LICENSE -->", () => "<!--\n" + read("LICENSE") + "\n-->")
  .replace("/* STYLES */", () => css)
  .replace("/* VIEWER */", () => script);
writeFileSync(new URL("firebell-cookbook.html", dist), html);
console.log("dist/firebell-cookbook.html");
