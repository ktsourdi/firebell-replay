import { diagnoseAppLogs, parseAppLogs } from "./sdk.ts";
import sample from "./examples/attempts.json" with { type: "json" };

// Synthetic records. The app already associated each observation with its attempt.
for (const [id, diagnosis] of diagnoseAppLogs(parseAppLogs(sample))) {
  console.log(`${id} · ${diagnosis.code}\n  ${diagnosis.detail}`);
}
