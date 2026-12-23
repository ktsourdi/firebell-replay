import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Bundle just the files needed for offline use. The CLI and SDK have one source of truth.
const src = ".agents/skills/firebell-triage";
const out = "dist/firebell-triage";
for (const dir of ["agents", "references", "scripts"]) mkdirSync(join(out, dir), { recursive: true });
for (const file of ["SKILL.md", "agents/openai.yaml", "references/events.md"]) {
  copyFileSync(join(src, file), join(out, file));
}
for (const file of ["cli.ts", "stdin.ts", "incident.ts", "sdk.ts", "app-logs.ts", "evidence.ts", "kit.ts", "monitor.ts"]) {
  copyFileSync(file, join(out, "scripts", file));
}
writeFileSync(join(out, "scripts/package.json"), '{"type":"module","private":true}\n');
copyFileSync("examples/attempts.json", join(out, "references/attempts.json"));
copyFileSync("examples/report.json", join(out, "references/report.json"));
for (const name of ["input", "output"]) {
  copyFileSync(`schemas/v2/${name}.json`, join(out, `references/${name}.schema.json`));
}
copyFileSync("LICENSE", join(out, "LICENSE"));
console.log(out);
