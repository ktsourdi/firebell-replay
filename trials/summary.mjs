import { header, toCsv } from "./protocol.mjs";

export class DuplicateSessionError extends Error {
  constructor() {
    super("Duplicate session number. Choose one export per session.");
  }
}

// Read only the fixed, unquoted two-row format produced by the browser.
// Round-tripping through the exporter enforces bounds, labels and assignment.
function readPair(text) {
  try {
    if (typeof text !== "string" || text.length > 1024) throw new Error();
    let source = text.replace(/^\uFEFF/, "").replaceAll("\r\n", "\n");
    if (!source.endsWith("\n")) source += "\n";
    const lines = source.split("\n");
    if (lines.length !== 4 || lines[0] !== header) throw new Error();
    const rows = lines.slice(1, 3).map(line => {
      const [session, id, mode, setup, time, checks, runs, correct, unsafe, timeout] = line.split(",");
      return {
        session: Number(session), case: id, mode,
        setup_seconds: setup === "" ? null : Number(setup),
        round_seconds: Number(time), manual_checks: Number(checks), replay_runs: Number(runs),
        correct_out_of_2: Number(correct), unsafe_claim: unsafe === "1", timeout: timeout === "1",
      };
    });
    if (rows.some(row => row.replay_runs > 1) || toCsv(rows) !== source) throw new Error();
    return rows;
  } catch {
    throw new TypeError("Use the original two-row CSV from each browser session.");
  }
}

function median(values) {
  if (!values.length) return null;
  const sorted = values.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function summarize(files) {
  if (!Array.isArray(files) || !files.length || files.length > 9999) {
    throw new RangeError("Choose one CSV per browser session.");
  }
  const seen = new Set();
  const totals = () => ({ correct: 0, unsafe: 0, timeouts: 0 });
  const byMode = { alone: totals(), replay: totals() };
  const assignments = Array.from({ length: 4 }, () => ({ sessions: 0, eligible: 0 }));
  const setup = [], times = [], checks = [];
  let used = 0;
  for (const file of files) {
    const rows = readPair(file);
    const { session, setup_seconds } = rows[0];
    if (seen.has(session)) throw new DuplicateSessionError();
    seen.add(session);
    setup.push(setup_seconds);
    const group = assignments[(session - 1) % 4];
    group.sessions++;
    for (const row of rows) {
      const stats = byMode[row.mode];
      stats.correct += row.correct_out_of_2;
      stats.unsafe += Number(row.unsafe_claim);
      stats.timeouts += Number(row.timeout);
    }
    const alone = rows.find(row => row.mode === "alone");
    const replay = rows.find(row => row.mode === "replay");
    if (!replay.replay_runs) continue;
    used++;
    if (rows.some(row => row.correct_out_of_2 !== 2 || row.timeout || row.unsafe_claim)) continue;
    group.eligible++;
    times.push(alone.round_seconds - replay.round_seconds);
    checks.push(alone.manual_checks - replay.manual_checks);
  }
  return {
    sessions: seen.size, used, byMode, assignments, medianSetupSeconds: median(setup),
    eligible: times.length, medianSecondsDelta: median(times), medianChecksDelta: median(checks),
  };
}
