const $ = s => document.querySelector(s);
const CATS = { all: "All", outfit: "Outfits", emote: "Emotes", pickaxe: "Pickaxes", wrap: "Wraps", other: "Other" };
let data = null, failed = false, category = "all", lastDrawn = "";

const when = v => v ? new Date(v).toLocaleString() : "Not yet";
function el(tag, text, cls) {
  const e = document.createElement(tag);
  if (text) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}
function route() {
  const hash = location.hash.slice(1);
  if (hash === "main") return;
  const page = ["dashboard", "discoveries", "about"].includes(hash) ? hash : "home";
  document.querySelectorAll("[data-page]").forEach(s => s.hidden = s.dataset.page !== page);
  document.querySelectorAll("nav a").forEach(a => a.hash === "#" + page ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
  $("#feed").hidden = !["dashboard", "discoveries"].includes(page);
  $("#feed-title").textContent = page === "dashboard" ? "Recent discoveries" : "All saved discoveries";
  lastDrawn = ""; draw(); scrollTo(0, 0);
}
function card(item) {
  const c = el("article", "", "card"), art = el("div", "", "art"), body = el("div");
  if (item.image) {
    const img = el("img");
    img.src = item.image; img.alt = item.name; img.loading = "lazy";
    img.onerror = () => art.replaceChildren("Image unavailable");
    art.append(img);
  } else art.textContent = "No image";
  body.append(el("span", "Public API data", "badge"), el("h3", item.name),
    el("small", item.category || "Category unknown"), el("small", "Detected " + when(item.foundAt)));
  c.append(art, body);
  return c;
}
function draw() {
  if (!data && !failed) return;
  const q = $("#q").value.trim().toLowerCase();
  let list = (data?.recent || []).filter(i => {
    const cat = CATS[i.category] ? i.category : "other";
    return (category === "all" || cat === category) && i.name.toLowerCase().includes(q);
  });
  if (location.hash === "#dashboard") list = list.slice(0, 8);
  const key = JSON.stringify([list, !!data, failed]);
  if (key === lastDrawn) return;
  lastDrawn = key;
  const message = !data ? "The scanner can't be reached. This page retries every 15 seconds."
    : data.recent.length ? "No matches. Clear the search or choose All."
    : !data.lastSuccess ? "No successful scan yet, so there is nothing to show."
    : "No new items detected yet. New feed entries will appear here.";
  $("#grid").replaceChildren(...(list.length ? list.map(card) : [el("p", message, "empty")]));
  $("#grid").setAttribute("aria-busy", "false");
}
function show() {
  const state = failed ? "Unreachable" : data.state;
  $("#state").textContent = state; $("#state").dataset.s = state;
  $("#result").textContent = failed
    ? "Can't reach the scanner." + (data ? " Figures below are from the last response and may be out of date." : "")
    : data.lastResult;
  if (!data) { $("#api").textContent = "Unknown"; return; }
  $("#api").textContent = failed ? "Unknown" : data.api;
  $("#found").textContent = data.totalDiscovered ?? "—";
  $("#check").textContent = when(data.lastCheck);
  $("#success").textContent = when(data.lastSuccess);
  $("#interval").textContent = data.intervalMs / 60000 + " minutes";
  $("#new").textContent = data.newCount ?? "—";
  $("#total").textContent = data.totalTracked ?? "—";
}
async function refresh() {
  try {
    const r = await fetch("/status", { signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error();
    data = await r.json(); failed = false;
  } catch { failed = true; }
  show(); draw();
  setTimeout(refresh, 15000);
}
for (const [key, label] of Object.entries(CATS)) {
  const b = el("button", label);
  b.type = "button"; b.setAttribute("aria-pressed", key === "all");
  b.onclick = () => {
    category = key;
    document.querySelectorAll(".chips button").forEach(x => x.setAttribute("aria-pressed", x === b));
    draw();
  };
  $(".chips").append(b);
}
$("#q").oninput = draw;
addEventListener("hashchange", route);
route(); refresh();

// Countdown to the next scan, based on the last scan time from /status.
const nextBox = el("div"), nextTime = el("dd", "—");
nextBox.append(el("dt", "Next scan in"), nextTime);
$(".stats").prepend(nextBox);
setInterval(() => {
  if (failed || !data?.lastCheck) { nextTime.textContent = "—"; return; }
  const left = Math.ceil((Date.parse(data.lastCheck) + data.intervalMs - Date.now()) / 1000);
  nextTime.textContent = left > 0
    ? Math.floor(left / 60) + ":" + String(left % 60).padStart(2, "0")
    : "Any moment";
}, 1000);
