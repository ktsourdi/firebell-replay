export const header = "session,case,mode,setup_seconds,round_seconds,manual_checks,replay_runs,correct_out_of_2,unsafe_claim,timeout";
const columns = header.split(",");

function inRange(value, max) {
  return Number.isInteger(value) && value >= 0 && value <= max;
}

export function roundsFor(session) {
  if (!inRange(session, 9999) || session === 0) throw new RangeError("Invalid trial session.");
  const aFirst = (session - 1) % 4 < 2;
  const aloneFirst = session % 2 === 1;
  return [
    { case: aFirst ? "A" : "B", mode: aloneFirst ? "alone" : "replay" },
    { case: aFirst ? "B" : "A", mode: aloneFirst ? "replay" : "alone" },
  ];
}

function validate(condition) {
  if (!condition) throw new TypeError("Invalid trial records.");
}

// Snapshot only plain data fields so validation and export use the same values.
function readRecord(record) {
  validate(record !== null && typeof record === "object" && !Array.isArray(record));
  const fields = Object.getOwnPropertyDescriptors(record);
  validate(Reflect.ownKeys(fields).length === columns.length);
  const row = {};
  for (const key of columns) {
    validate(Object.hasOwn(fields, key) && Object.hasOwn(fields[key], "value"));
    row[key] = fields[key].value;
  }
  return row;
}

export function toCsv(rounds) {
  validate(Array.isArray(rounds) && rounds.length === 2);
  const rows = [readRecord(rounds[0]), readRecord(rounds[1])];
  const session = rows[0].session;
  const plan = roundsFor(session);
  const lines = [header];
  for (const [index, row] of rows.entries()) {
    validate(row.session === session && row.case === plan[index].case && row.mode === plan[index].mode);
    validate(index === 0 ? inRange(row.setup_seconds, 86400) : row.setup_seconds === null);
    validate(inRange(row.round_seconds, 180) && row.timeout === (row.round_seconds === 180));
    validate(inRange(row.manual_checks, 999) && inRange(row.replay_runs, 999));
    validate(row.mode === "replay" || row.replay_runs === 0);
    validate(typeof row.unsafe_claim === "boolean" && inRange(row.correct_out_of_2, row.unsafe_claim ? 1 : 2));
    lines.push(columns.map(key => typeof row[key] === "boolean" ? Number(row[key]) : row[key]).join(","));
  }
  return lines.join("\n") + "\n";
}
