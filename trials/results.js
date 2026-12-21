// The offline build provides summarize, roundsFor and toCsv.
const byId = id => document.getElementById(id);
let downloadText = "";
let selection = 0;

const limits = "This is an exploratory comparison of prepared events. Practice, case order and selecting " +
  "only successful uses can bias it. Setup covers opening the browser trial. The files cannot establish " +
  "SDK integration effort, team independence or how many sessions were interrupted.";

function clear() {
  selection++;
  downloadText = "";
  byId("files").value = "";
  byId("output").hidden = byId("clear").hidden = true;
  byId("save").disabled = true;
  byId("output").querySelector("details").open = false;
  for (const id of ["status", "coverage", "tiles", "differences", "accuracy", "meaning", "order"]) {
    byId(id).replaceChildren();
  }
}

function entry(parent, title, value) {
  const tile = parent === "tiles";
  const item = document.createElement("div");
  if (tile) item.className = "card";
  const label = document.createElement(tile ? "span" : "dt");
  const metric = document.createElement(tile ? "strong" : "dd");
  label.textContent = title;
  metric.textContent = value;
  item.append(label, metric);
  byId(parent).append(item);
}

function delta(value, unit = "") {
  if (value === null) return "N/A";
  return (value > 0 ? "+" : "") + value + unit;
}

function display(files, example) {
  const result = summarize(files);
  const { sessions, used, eligible, medianSetupSeconds, byMode } = result;
  const { alone, replay } = byMode;
  const fraction = (n, denominator = sessions) => n + " / " + denominator;
  const coverage = "Sessions with unused replay — " + (sessions - used) +
    ". Pairs excluded from time and check comparisons — " + (sessions - eligible) + ".";
  const overview = [
    ["Sessions", String(sessions)], ["Replay used", fraction(used)],
    ["Eligible pairs", fraction(eligible)], ["Median setup", medianSetupSeconds + " s"],
  ];
  const accuracy = [
    ["Events only", fraction(alone.correct, 2 * sessions)],
    ["Replay available", fraction(replay.correct, 2 * sessions)],
    ["Unsafe · events only", fraction(alone.unsafe)],
    ["Unsafe · replay available", fraction(replay.unsafe)],
    ["Timeouts · events only", fraction(alone.timeouts)],
    ["Timeouts · replay available", fraction(replay.timeouts)],
  ];
  const differences = [
    ["Time", delta(result.medianSecondsDelta, " s")],
    ["Manual checks", delta(result.medianChecksDelta)],
  ];
  const meaning = (eligible ? "Positive values mean fewer seconds or checks with replay. Negative values mean more. "
    : "No pair qualifies. A difference cannot be estimated. ") +
    "Both rounds must be fully correct, on time and safe, with replay actually used.";
  const order = "Eligible / total by first round — " + result.assignments.map((slot, i) =>
    ["A alone", "A replay", "B alone", "B replay"][i] + " " + slot.eligible + "/" + slot.sessions).join(", ") + ".";
  for (const pair of overview) entry("tiles", ...pair);
  for (const pair of accuracy) entry("accuracy", ...pair);
  for (const pair of differences) entry("differences", ...pair);
  byId("coverage").textContent = coverage;
  byId("meaning").textContent = meaning;
  byId("order").textContent = order;
  byId("limits").textContent = limits;
  byId("sample-flag").hidden = !example;
  byId("save").hidden = byId("save").disabled = example;
  if (!example) {
    const lines = pairs => pairs.map(([label, value]) => label + " — " + value).join("\n");
    downloadText = [
      "Firebell Replay | Private browser pilot", lines(overview), coverage,
      "Correct attempts by assignment, unsafe rounds and timeouts (flags can overlap)", lines(accuracy),
      "Median paired differences (events only minus replay)", lines(differences), meaning,
      order, limits, "Share only with permission.",
    ].join("\n\n") + "\n";
  }
  byId("output").hidden = byId("clear").hidden = false;
  byId("status").textContent = "";
  byId("heading").textContent = example ? "Example overview" : "Session overview";
  byId("heading").focus({ preventScroll: true });
}

byId("choose").onclick = () => byId("files").click();
byId("clear").onclick = () => {
  clear();
  byId("choose").focus();
};
byId("files").onchange = async event => {
  const files = Array.from(event.target.files);
  clear();
  const id = selection;
  byId("status").textContent = "Reading files locally…";
  try {
    if (files.length > 9999 || files.some(file => file.size > 1024)) throw new Error();
    const texts = await Promise.all(files.map(file => file.text()));
    if (id === selection) display(texts, false);
  } catch (error) {
    // Never echo a filename, an OS error, a partial result or input content.
    if (id === selection) {
      clear();
      byId("status").textContent = "No summary created. " + (error instanceof DuplicateSessionError
        ? error.message : "Select one original two-row browser CSV per session.");
    }
  }
};

byId("sample").onclick = () => {
  clear();
  const sample = [1, 2, 3, 4].map(session => toCsv(roundsFor(session).map((round, i) => {
    const assisted = round.mode === "replay";
    const unsafe = session === 4 && assisted;
    return {
      ...round, session, setup_seconds: i === 0 ? 15 + 2 * session : null,
      round_seconds: assisted ? [54, 91, 82, 67][session - 1] : 80,
      manual_checks: assisted ? 3 + session : 5, replay_runs: Number(assisted && session !== 3),
      correct_out_of_2: unsafe ? 1 : 2, unsafe_claim: unsafe, timeout: false,
    };
  })));
  display(sample, true);
};

byId("save").onclick = () => {
  if (!downloadText) return;
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([downloadText], { type: "text/plain;charset=utf-8" }));
  link.download = "firebell-browser-summary.txt";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
};
window.addEventListener("pageshow", event => { if (event.persisted) clear(); });
clear();
