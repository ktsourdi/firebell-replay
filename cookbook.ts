import { loadRecipe, recipes } from "./cookbook/recipes.ts";

const usage = "node cookbook.ts [timeout|retry|simulation|expiry|rpc|wallet|lost|lost-expired|lost-retry] [--at INDEX]";

function run(args: string[]) {
  if (!args.length || (args.length === 1 && args[0] === "--help")) {
    console.log("Firebell · Incident Cookbook  /  synthetic data\n");
    for (const recipe of recipes) console.log(recipe.id.padEnd(13), recipe.question);
    console.log("\n" + usage + "\nUse --at to stop after a zero-based input row.");
    return;
  }
  const recipe = recipes.find(r => r.id === args[0]);
  if (!recipe || !(args.length === 1 ||
      (args.length === 3 && args[1] === "--at" && /^(0|[1-9][0-9]*)$/.test(args[2])))) {
    throw new RangeError();
  }
  const { title, question, format, frames, events } = loadRecipe(recipe);
  const at = args.length === 1 ? frames.length - 1 : Number(args[2]);
  if (at >= frames.length) throw new RangeError();

  console.log(`Firebell · ${title}  /  ${format}  /  synthetic data\n${question}\n`);
  for (const [i, event] of events.slice(0, at + 1).entries()) {
    const { attemptId, elapsedMs, name, detail } = event;
    const time = elapsedMs === null ? "" : `+${elapsedMs}ms`;
    console.log(`#${i}  ${attemptId}  ${time}  ${name}  ${detail}`.trimEnd());
  }
  const frame = frames[at];
  console.log("\n" + frame.finding);
  for (const { attemptId, code, evidence } of frame.outcomes) {
    const refs = evidence.map(i => "#" + i).join(", ");
    console.log(`  ${attemptId} · ${code ?? "no evidence"}${refs ? "  /  " + refs : ""}`);
  }
  if (frame.trigger) console.log("Notice · " + frame.trigger);
  console.log("Next check · " + frame.next);
  if (at + 1 < frames.length) console.log(`\nContinue with node cookbook.ts ${recipe.id} --at ${at + 1}`);
}

try {
  run(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof RangeError)) throw error;
  console.error(usage + "\nChoose an existing recipe and a zero-based row in its fixture.");
  process.exitCode = 2;
}
