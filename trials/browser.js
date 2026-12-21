// The offline build provides cases, replayReport, roundsFor and toCsv.
const byId = id => document.getElementById(id);
const sections = document.querySelectorAll("main section");
const form = byId("metrics");
let session, rounds, current, started, timer, csv;

function show(id) {
  for (const section of sections) section.hidden = section.id !== id;
  byId("clear").hidden = id === "setup";
  const title = byId(id).querySelector("h1");
  title.tabIndex = -1;
  title.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

function text(tag, value, className = "") {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = value;
  return node;
}

function erase(next = 1) {
  clearInterval(timer);
  session = rounds = current = started = timer = csv = undefined;
  byId("enroll").reset();
  byId("enroll").elements.session.value = next;
  form.reset();
  for (const id of ["rows", "report", "summary", "comparison", "preview", "case", "round-label", "method"]) {
    byId(id).replaceChildren();
  }
  form.querySelector(".pair").replaceChildren();
  show("setup");
}

function discard(next) {
  if (window.confirm("Clear this session and its unsaved metrics?")) erase(next);
  else if (timer !== undefined) tick();
}
byId("clear").onclick = () => discard(1);
byId("next").onclick = () => discard(session % 9999 + 1);
window.addEventListener("pageshow", event => { if (event.persisted) erase(); });

byId("enroll").onsubmit = event => {
  event.preventDefault();
  session = event.target.elements.session.valueAsNumber;
  rounds = roundsFor(session).map(round => ({ ...round, session, replay_runs: 0 }));
  brief(0);
};

function brief(index) {
  current = rounds[index];
  byId("first-timeout").hidden = !rounds[0].timeout;
  byId("brief").querySelector("h1").setAttribute("aria-describedby", rounds[0].timeout ? "first-timeout" : "round-label");
  byId("round-label").textContent = "Round " + (index + 1) + " of 2";
  byId("method").textContent = current.mode === "alone"
    ? "For this round, use the app events alone."
    : "For this round, you can also select Run replay to see Firebell’s report.";
  show("brief");
}

function rowFor({ attemptId, elapsedMs, event, ...fields }, index) {
  const row = document.createElement("tr");
  const extra = Object.entries(fields).map(([k, v]) => k + "=" + v).join(", ");
  for (const value of [index, attemptId, elapsedMs, event, extra]) row.append(text("td", value));
  return row;
}

byId("begin").onclick = () => {
  const assisted = current.mode === "replay";
  byId("case").textContent = "Round " + (rounds.indexOf(current) + 1) + " · Case " + current.case;
  byId("rows").replaceChildren(...cases[current.case].map(rowFor));
  byId("tool-title").textContent = assisted ? "Firebell Replay" : "App events only";
  byId("hint").textContent = assisted
    ? "Run the local SDK on these ten events."
    : "Use the ten events in the table for your handoff.";
  byId("run").hidden = !assisted;
  byId("warning").textContent = "";
  show("live");
  started = { wall: Date.now(), monotonic: performance.now() };
  timer = setInterval(tick, 200);
  tick();
};

// A delayed timer callback must never grant extra time after a sleeping tab.
function tick() {
  const ms = Math.max(Date.now() - started.wall, performance.now() - started.monotonic);
  const elapsed = Math.min(180, Math.floor(ms / 1000));
  const left = 180 - elapsed;
  byId("clock").textContent = [Math.floor(left / 60), left % 60].map(n => String(n).padStart(2, "0")).join(":");
  byId("clock").classList.toggle("urgent", left <= 30);
  if (left > 0 && left <= 30 && !byId("warning").textContent) {
    byId("warning").textContent = left + " seconds remaining.";
  }
  current.round_seconds = elapsed;
  if (left === 0) complete(true);
  return left > 0;
}

byId("run").onclick = () => {
  if (timer === undefined || current.mode !== "replay" || !tick()) return;
  const { attempts } = replayReport(cases[current.case]);
  current.replay_runs++;
  byId("report").replaceChildren(...attempts.map(attempt => {
    const article = document.createElement("article");
    article.append(text("strong", attempt.attemptId + " · " + attempt.title),
      text("p", attempt.detail),
      text("p", "Rows " + attempt.evidence.map(e => e.index).join(", "), "meta"));
    if (attempt.nextCheck) article.append(text("p", "Next check — " + attempt.nextCheck));
    return article;
  }));
  byId("hint").hidden = true;
  byId("run").hidden = true;
  byId("report").focus();
};

byId("finish").onclick = () => {
  if (timer !== undefined && tick()) complete(false);
};

function complete(timeout) {
  clearInterval(timer);
  timer = undefined;
  current.timeout = timeout;
  byId("rows").replaceChildren();
  byId("report").replaceChildren();
  byId("hint").hidden = false;
  if (current === rounds[0]) brief(1);
  else {
    byId("last-timeout").hidden = !timeout;
    byId("handover").querySelector("h1").setAttribute("aria-describedby", timeout ? "last-timeout" : "");
    show("handover");
  }
}

const nameOf = r => "Case " + r.case + " · " + (r.mode === "alone" ? "Events only" : "Replay available");
const timing = r => r.round_seconds + "s" + (r.timeout ? " (timeout)" : "") + " · Replay runs " + r.replay_runs;

byId("review").onclick = () => {
  form.querySelector(".pair").replaceChildren(...rounds.map(r => {
    const field = byId("rubric").content.firstElementChild.cloneNode(true);
    field.querySelector("legend").textContent = nameOf(r);
    field.querySelector(".meta").textContent = timing(r);
    const { unsafe, correct } = field.elements;
    field.onchange = () => correct.setCustomValidity(unsafe.value === "1" && correct.value === "2"
      ? "An unsafe attempt cannot be scored correct." : "");
    return field;
  }));
  show("score");
};

form.onsubmit = event => {
  event.preventDefault();
  const records = rounds.map((r, i) => {
    const { checks, correct, unsafe } = form.querySelectorAll("fieldset")[i].elements;
    return {
      ...r, setup_seconds: i === 0 ? form.elements.setup.valueAsNumber : null,
      manual_checks: checks.valueAsNumber, correct_out_of_2: Number(correct.value), unsafe_claim: unsafe.value === "1",
    };
  });
  csv = toCsv(records);
  byId("preview").textContent = csv;
  byId("summary").replaceChildren(...records.map(r => {
    const panel = document.createElement("article");
    panel.className = "card";
    panel.append(text("h2", nameOf(r)), text("p", timing(r), "meta"),
      text("p", r.correct_out_of_2 + "/2 correct · " + r.manual_checks + " manual checks" +
        (r.unsafe_claim ? " · Unsafe claim" : "")));
    return panel;
  }));
  const accurate = records.every(r => !r.timeout && !r.unsafe_claim && r.correct_out_of_2 === 2);
  const used = records.some(r => r.replay_runs > 0);
  byId("comparison").textContent = (!used ? "Replay was available but unused. " : "") +
    (accurate && used
      ? "Both rounds met the scoring criteria. One pair alone cannot establish a speed improvement."
      : "Keep both results in the totals. Exclude this pair from comparisons of time and manual checks with replay usage.");
  show("result");
};
byId("edit").onclick = () => show("score");
byId("save").onclick = () => {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  link.download = "firebell-browser-" + session + ".csv";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
};

erase();
