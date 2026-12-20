import { diagnose, fixtures } from "./evidence.ts";
import { replay, scenarios } from "./index.ts";

for (const [name, observations] of Object.entries(scenarios)) {
  console.log(`\n${name} (simulated data)`);
  console.table(
    observations.map(({ atMs, kind }, index) => ({
      atMs,
      observation: kind,
      outcome: replay(observations.slice(0, index + 1)).outcome,
    })),
  );
}

for (const [name, observations] of Object.entries(fixtures)) {
  const { title, detail } = diagnose(observations);
  console.log(`\n${name} (simulated data)`);
  console.table(
    observations.map(({ kind }, index) => ({
      observation: kind,
      finding: diagnose(observations.slice(0, index + 1)).code,
    })),
  );
  console.log(title);
  console.log(detail);
}
