const $ = id => document.getElementById(id);
const number = n => String(n).padStart(2, "0");
const element = (tag, text) => {
  const item = document.createElement(tag);
  item.textContent = text;
  return item;
};
let current = cases[0];
let at = current.focus;
let copyTimer;

function select(index) {
  current = cases[index];
  at = current.focus;
  $("pick").selectedIndex = index;
  for (const [i, button] of Array.from($("list").children).entries()) {
    button.setAttribute("aria-pressed", String(index === i));
  }
  $("case").textContent = "Case " + number(index + 1);
  $("format").textContent = current.format;
  $("question").textContent = current.question;
  $("test").hidden = !current.test;
  $("raw").textContent = current.raw;
  $("instructions").textContent = current.test
    ? "These files cover the full case. Save the test beside sdk.ts in a Firebell checkout. Review its expectations, then run node --test " + current.id + ".test.mjs."
    : "This is a wallet timeline for replay() in index.ts. Run node --test cookbook.test.ts in the checkout to check the decline.";
  document.querySelector("details").open = false;
  render();
}

function render() {
  const frame = current.frames[at];
  const count = current.events.length;
  $("progress").textContent = (at + 1) + " / " + count;
  $("events").replaceChildren();
  for (const [i, event] of current.events.entries()) {
    const row = element("li", "");
    if (i > at) {
      row.className = "hidden-row";
      const remaining = count - i;
      row.textContent = remaining + (remaining === 1 ? " observation remaining" : " observations remaining");
      $("events").append(row);
      break;
    } else {
      const button = element("button", "");
      button.setAttribute("aria-current", i === at ? "step" : "false");
      const heading = element("span", event.attemptId + " · " + (event.elapsedMs === null ? "—" : "+" + event.elapsedMs + " ms"));
      button.append(element("b", "#" + i), heading, element("strong", event.name));
      if (event.detail) button.append(element("small", event.detail));
      button.onclick = () => {
        at = i;
        render();
        $("events").querySelector('[aria-current="step"]').focus();
      };
      row.append(button);
    }
    $("events").append(row);
  }
  $("back").disabled = at === 0;
  $("next").textContent = at === count - 1 ? "Restart ↺" : "Next event →";
  $("finding").textContent = frame.finding;
  $("advice").textContent = frame.next;
  $("outcomes").replaceChildren();
  for (const outcome of frame.outcomes) {
    const line = element("div", "");
    line.append(element("span", outcome.attemptId), element("strong", outcome.code ?? "—"),
      element("span", outcome.evidence.map(n => "#" + n).join(" ")));
    $("outcomes").append(line);
  }
  if (frame.trigger && !frame.outcomes.some(o => o.code === frame.trigger)) {
    $("outcomes").append(element("small", "Notice · " + frame.trigger));
  }
  $("command").textContent = "node cookbook.ts " + current.id + " --at " + at;
  clearTimeout(copyTimer);
  $("copy").textContent = "Copy";
}

function save(filename, content) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content], { type: "application/octet-stream" }));
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

cases.forEach((item, index) => {
  const button = element("button", "");
  button.append(element("span", number(index + 1)), element("strong", item.title));
  button.onclick = () => select(index);
  $("list").append(button);
  $("pick").add(new Option(number(index + 1) + "   " + item.title, String(index)));
});
$("pick").onchange = () => select($("pick").selectedIndex);
$("back").onclick = () => { if (at > 0) { at--; render(); } };
$("next").onclick = () => { at = (at + 1) % current.frames.length; render(); };
$("json").onclick = () => save(current.id + ".json", current.raw);
$("test").onclick = () => { if (current.test) save(current.id + ".test.mjs", current.test); };
$("copy").onclick = async () => {
  const command = $("command").textContent;
  try {
    await navigator.clipboard.writeText(command);
    if ($("command").textContent !== command) return;
    $("copy").textContent = "Copied";
  } catch {
    const range = document.createRange();
    range.selectNodeContents($("command"));
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    $("copy").textContent = "Selected";
  }
  clearTimeout(copyTimer);
  copyTimer = setTimeout(() => { $("copy").textContent = "Copy"; }, 2000);
};
select(0);
