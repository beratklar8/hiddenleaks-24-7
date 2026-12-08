const $ = s => document.querySelector(s);
const CATS = { all: "All", outfit: "Skins", emote: "Emotes", pickaxe: "Pickaxes", wrap: "Wraps", other: "Other" };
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
  const page = ["dashboard", "discoveries", "updates", "status", "shop", "cosmetics", "search", "map", "locker", "stats", "alerts", "history", "account", "about"].includes(hash) ? hash : "home";
  document.querySelectorAll("[data-page]").forEach(s => s.hidden = s.dataset.page !== page);
  document.querySelectorAll("nav a").forEach(a => a.hash === "#" + page ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
  $("#feed").hidden = !["dashboard", "discoveries"].includes(page);
  $("#feed-title").textContent = page === "dashboard" ? "Recent discoveries" : "Newly detected and current feed";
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
    el("small", item.category || "Category unknown"), el("small", item.foundAt ? "Detected " + when(item.foundAt)
      : "In the current feed" + (item.added ? ", added " + new Date(item.added).toLocaleDateString() : "")));
  c.append(art, body);
  return c;
}
function draw() {
  if (!data && !failed) return;
  const q = $("#q").value.trim().toLowerCase();
  const found = data?.recent || [], ids = new Set(found.map(i => i.id));
  const all = location.hash === "#discoveries" ? found.concat((data?.feed || []).filter(i => !ids.has(i.id))) : found;
  let list = all.filter(i => {
    const cat = CATS[i.category] ? i.category : "other";
    return (category === "all" || cat === category) && i.name.toLowerCase().includes(q);
  });
  if (location.hash === "#dashboard") list = list.slice(0, 8);
  const key = JSON.stringify([list, !!data, failed]);
  if (key === lastDrawn) return;
  lastDrawn = key;
  const message = !data ? "The scanner can't be reached. This page retries every 15 seconds."
    : all.length ? "No matches. Clear the search or choose All."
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
    document.querySelectorAll("#feed .chips button").forEach(x => x.setAttribute("aria-pressed", x === b));
    draw();
  };
  $("#feed .chips").append(b);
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

// Updates page: automatic news and map names, plus hand-written entries from updates.json.
const TOPICS = { all: "All", map: "Map and POIs", gameplay: "Gameplay", weapons: "Weapons and items", npc: "NPCs and bosses",
  collab: "Collabs", upcoming: "Upcoming", rumour: "Rumours", events: "Live events", tournaments: "Tournaments",
  files: "Files and hidden content", news: "News" };
let mapImage = null, topic = "all", posts = [], problems = [];
function post(p) {
  const c = el("article", "", "card"), body = el("div");
  body.append(el("span", p.label, "badge"), el("h3", p.title), el("small", TOPICS[p.category] || p.category));
  if (p.text) body.append(el("p", p.text));
  if (p.date) body.append(el("small", p.date));
  if (String(p.source).startsWith("https://")) {
    const a = el("a", "Source"); a.href = p.source; a.target = "_blank"; a.rel = "noopener"; body.append(a);
  }
  const art = el("div");
  if (String(p.image).startsWith("https://")) {
    const img = el("img"); img.src = p.image; img.alt = ""; img.loading = "lazy"; img.style.width = "100%";
    img.onerror = () => img.remove(); art.append(img);
  }
  c.append(art, body);
  return c;
}
function drawPosts() {
  const list = posts.filter(p => topic === "all" || p.category === topic);
  const out = list.map(post);
  if (!out.length) out.push(el("p", "Nothing here yet.", "empty"));
  if (topic === "map" && String(mapImage).startsWith("https://")) {
    const img = el("img"); img.src = mapImage; img.alt = "Current Fortnite map with location names";
    img.style.cssText = "grid-column:1/-1;width:100%;max-width:700px";
    out.unshift(img);
  }
  $("#updates").replaceChildren(...problems.map(t => el("p", t, "empty")), ...out);
}
async function loadPosts() {
  const get = url => fetch(url).then(r => { if (!r.ok) throw new Error(); return r.json(); });
  const [own, auto] = await Promise.allSettled([get("/updates.json"), get("/extra")]);
  posts = []; problems = [];
  if (own.status === "fulfilled" && Array.isArray(own.value)) {
    posts = own.value.filter(p => p && p.title).map(p => ({ ...p,
      label: p.status === "official" && String(p.source).startsWith("https://") && p.category !== "rumour" ? "Official" : "Unconfirmed" }));
  } else problems.push("updates.json could not be read. Check its commas and quotes.");
  if (auto.status === "fulfilled") {
    const { news, map } = auto.value;
    mapImage = map.image;
    if (news.ok === false) problems.push("News is unavailable right now.");
    if (map.ok === false) problems.push("Map data is unavailable right now.");
    posts.push(...map.pois.map(p => ({ category: "map", title: p.name, label: p.isNew ? "New location" : "Public API data" })),
      ...news.items.map(n => ({ ...n, category: "news", label: "Public API data" })));
  } else problems.push("News and map data could not be loaded.");
  drawPosts();
}
for (const [key, label] of Object.entries(TOPICS)) {
  const b = el("button", label);
  b.type = "button"; b.setAttribute("aria-pressed", key === "all");
  b.onclick = () => {
    topic = key;
    document.querySelectorAll("#topics button").forEach(x => x.setAttribute("aria-pressed", x === b));
    drawPosts();
  };
  $("#topics").append(b);
}
loadPosts(); setInterval(loadPosts, 60000);

// Fortnite server status from Epic's public status page.
const serverBox = el("div", "", "panel");
const statusPage = el("section");
statusPage.dataset.page = "status";
const verdict = el("h1", "Checking Fortnite servers");
statusPage.append(verdict, serverBox);
$("#main").append(statusPage);
const statusLink = el("a", "Status"); statusLink.href = "#status";
$('nav a[href="#about"]').before(statusLink);
route();
async function loadServers() {
  let s;
  try { s = (await (await fetch("/extra")).json()).servers; } catch { s = { ok: false }; }
  const lines = !s ? [el("p", "Checking…")] : !s.ok ? [el("p", "Server status is unavailable right now.")]
    : [...s.parts.map(p => el("p", p.name + ": " + p.status.replaceAll("_", " "))),
       el("small", "Source: Epic Games status page, checked " + when(s.checked))];
  const down = s?.ok && s.parts.filter(p => p.status !== "operational");
  verdict.textContent = !s ? "Checking Fortnite servers" : !s.ok ? "Server status unknown"
    : down.length ? "Some Fortnite services have problems" : "Fortnite services are operational";
  if (s?.ok) lines.push(el("h2", "Current Epic Games incidents"), ...(s.incidents?.length
    ? s.incidents.map(i => el("p", i.name + ": " + i.status)) : [el("p", "None listed by Epic.")]));
  if (s?.ok) lines.push(el("h2", "Planned maintenance"), ...(s.planned?.length
    ? s.planned.map(m => el("p", m.name + ", " + when(m.from))) : [el("p", "None listed by Epic.")]));
  serverBox.replaceChildren(el("h2", "Fortnite servers"), ...lines);
}
loadServers(); setInterval(loadServers, 60000);

// Home page: newest cosmetics from the current feed.
const latest = el("div", "", "latest"), latestGrid = el("div", "", "grid");
latest.append(el("h2", "Latest in the feed"), latestGrid);
latest.hidden = true;
$('[data-page="home"]').append(latest);
let latestKey = "";
setInterval(() => {
  const top = [...(data?.feed || [])].filter(i => i.image)
    .sort((a, b) => String(b.added).localeCompare(String(a.added))).slice(0, 8);
  const key = top.map(i => i.id).join();
  if (key === latestKey) return;
  latestKey = key;
  latest.hidden = !top.length;
  latestGrid.replaceChildren(...top.map(card));
}, 1000);

// Item Shop page.
const shopPage = el("section"), shopSearch = el("input"), shopGrid = el("div", "", "grid"), shopNote = el("p", "", "note");
shopPage.dataset.page = "shop";
shopSearch.type = "search"; shopSearch.placeholder = "Search the shop"; shopSearch.setAttribute("aria-label", "Search the shop");
shopPage.append(el("h1", "Item Shop"), shopSearch, shopNote, shopGrid);
$("#main").append(shopPage);
const shopLink = el("a", "Shop"); shopLink.href = "#shop";
$('nav a[href="#updates"]').before(shopLink);
let shop = null;
function drawShop() {
  const list = (shop?.items || []).filter(i => i.name.toLowerCase().includes(shopSearch.value.toLowerCase()));
  shopNote.textContent = !shop ? "Loading the shop…" : !shop.ok ? "The shop is unavailable right now." : list.length + " offers from the public API";
  shopGrid.replaceChildren(...list.map(i => {
    const c = el("article", "", "card"), art = el("div", "", "art"), body = el("div");
    if (String(i.image).startsWith("https://")) {
      const img = el("img"); img.src = i.image; img.alt = i.name; img.loading = "lazy";
      img.onerror = () => art.replaceChildren("No image"); art.append(img);
    } else art.textContent = "No image";
    body.append(el("h3", i.name), el("span", i.price + " V-Bucks", "badge"));
    if (i.was > i.price) body.append(el("small", "Normally " + i.was));
    c.append(art, body);
    return c;
  }));
}
async function loadShop() {
  try { shop = (await (await fetch("/extra")).json()).shop || null; } catch { shop = { ok: false, items: [] }; }
  drawShop();
  setTimeout(loadShop, shop ? 300000 : 5000);
}
shopSearch.oninput = drawShop;
route(); loadShop();

// Keep the active menu item visible on narrow screens.
const showActive = () => $("nav a[aria-current]")?.scrollIntoView({ block: "nearest", inline: "center" });
function markNav() {
  document.querySelectorAll("nav a").forEach(a => a.hash === (location.hash || "#home") ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
  showActive(); scrollTo(0, 0);
}
addEventListener("hashchange", markNav); markNav();

// Coloured status rows with a pulsing dot.
new MutationObserver(() => serverBox.querySelectorAll("p:not(.dot)").forEach(p => {
  const m = p.textContent.match(/: (operational|degraded performance|partial outage|major outage|under maintenance)$/);
  if (m) p.className = "dot" + (m[1] === "operational" ? "" : " bad");
})).observe(serverBox, { childList: true });

// Home rows: Item Shop first, then the newest cosmetics.
const viewAll = hash => { const a = el("a", "View all"); a.href = hash; return a; };
latest.querySelector("h2").append(viewAll("#discoveries"));
const shopRow = el("div", "", "latest shop"), shopRowGrid = el("div", "", "grid"), shopTitle = el("h2", "Item Shop");
shopTitle.append(viewAll("#shop"));
shopRow.append(shopTitle, shopRowGrid);
shopRow.hidden = true;
latest.before(shopRow);
let shopRowKey = "";
setInterval(() => {
  const top = (shop?.items || []).slice(0, 6), key = JSON.stringify(top);
  if (key === shopRowKey) return;
  shopRowKey = key;
  shopRow.hidden = !top.length;
  drawShop();
  const wanted = new Set(top.map(i => i.name));
  shopRowGrid.replaceChildren(...[...shopGrid.children].filter(c => wanted.has(c.querySelector("h3").textContent)).slice(0, 6).map(c => c.cloneNode(true)));
}, 1000);
// Item popup, favourites, sharing and shop reset countdown.
(() => {
  const make = (t, text, cls) => { const e = document.createElement(t); if (text) e.textContent = text; if (cls) e.className = cls; return e; };
  const read = () => { try { return JSON.parse(localStorage.getItem("hl-fav")) || []; } catch { return []; } };
  const box = make("dialog", "", "pop"), inner = make("div"), fav = make("button", "", "btn"), share = make("button", "Share", "btn ghost"), close = make("button", "Close", "btn ghost");
  box.append(inner, fav, share, close);
  const favs = make("p", "", "favs");
  document.body.append(box);
  document.querySelector('[data-page="home"]').prepend(favs);
  let name = "";
  const label = () => {
    const list = read();
    fav.textContent = list.includes(name) ? "♥ Saved" : "♡ Favourite";
    favs.textContent = list.length ? "♥ Your favourites: " + list.join(", ") : "";
  };
  const open = card => {
    name = card.querySelector("h3")?.textContent || "";
    if (!name) return;
    inner.replaceChildren(...[...card.cloneNode(true).childNodes]);
    label(); box.showModal();
  };
  document.addEventListener("click", e => {
    const card = e.target.closest("article.card");
    if (card && !box.contains(card) && !e.target.closest("a")) open(card);
  });
  document.addEventListener("keydown", e => { if (e.key === "Enter" && e.target.matches("article.card")) open(e.target); });
  const focusable = () => document.querySelectorAll("article.card:not([tabindex])").forEach(c => c.tabIndex = 0);
  new MutationObserver(focusable).observe(document.querySelector("main"), { childList: true, subtree: true });
  focusable();
  fav.onclick = () => {
    const list = read();
    try { localStorage.setItem("hl-fav", JSON.stringify(list.includes(name) ? list.filter(n => n !== name) : [...list, name])); } catch {}
    label();
  };
  share.onclick = async () => {
    const text = name + " on HIDDENLEAKS TRACKER";
    try {
      if (navigator.share) await navigator.share({ text, url: location.href });
      else { await navigator.clipboard.writeText(text + " " + location.href); share.textContent = "Copied"; }
    } catch {}
  };
  close.onclick = () => box.close();
  const timer = make("p", "", "reset");
  document.querySelector('[data-page="home"]').prepend(timer);
  const tick = () => {
    const s = 86400 - Math.floor(Date.now() / 1000) % 86400;
    timer.textContent = "Next daily shop reset in " + [s / 3600, s / 60 % 60, s % 60].map(n => String(Math.floor(n)).padStart(2, "0")).join(":");
  };
  tick(); setInterval(tick, 1000); label();
})();

// Hub tiles open the matching topic on the Updates page.
document.querySelectorAll(".hub [data-topic]").forEach(a => a.addEventListener("click", () => {
  const index = Object.keys(TOPICS).indexOf(a.dataset.topic);
  document.querySelectorAll("#topics button")[index]?.click();
}));

// Scanner details, logs and administrator Scan Now.
const adminBox = el("div", "", "panel"), details = el("div"), pass = el("input"), go = el("button", "Scan now", "btn"), answer = el("p");
pass.type = "password"; pass.placeholder = "Admin password"; pass.setAttribute("aria-label", "Admin password");
go.type = "button";
adminBox.append(el("h2", "Scanner details"), details, pass, go, answer);
$('[data-page="dashboard"]').append(adminBox);
function drawDetails() {
  if (!data?.logs) return;
  const today = data.recent.filter(r => r.kind !== "updated" && new Date(r.foundAt).toDateString() === new Date().toDateString()).length;
  details.replaceChildren(...[
    "Scanner: " + (failed ? "offline" : "online"), "Total scans: " + data.totalScans, "Cosmetics checked: " + data.totalChecked,
    "Discoveries today: " + today, "Database: " + data.database, "Storage: " + data.storage, "Last error: " + (data.lastError || "none recorded")
  ].map(t => el("p", t)), el("h2", "Recent scans"), ...data.logs.slice(0, 10).map(l => el("p",
    `${when(l.started)} · ${l.trigger} · ${l.ok ? "OK" : "FAILED"} · HTTP ${l.http ?? "none"} · ${l.received} received, ${l.existing} known, ${l.new} new, ${l.updated} changed, ${l.duplicates} duplicates, ${l.saved} saved · ${l.durationMs} ms${l.error ? " · " + l.error : ""}`)));
}
go.onclick = async () => {
  go.disabled = true; answer.textContent = "Scanning…";
  try { answer.textContent = (await (await fetch("/scan", { method: "POST", headers: { "x-admin-password": pass.value } })).json()).message; }
  catch { answer.textContent = "Could not reach the server, or the password contains unsupported characters."; }
  go.disabled = false;
};
setInterval(drawDetails, 2000);

// Cosmetics database page.
const db = el("section"), dbBar = el("div", "", "filters"), dbNote = el("p", "", "note"), dbGrid = el("div", "", "grid"), dbPager = el("div", "", "chips");
db.dataset.page = "cosmetics";
db.append(el("h1", "Cosmetics"), dbBar, dbNote, dbGrid, dbPager);
$("#main").append(db);
const dbLink = el("a", "Cosmetics"); dbLink.href = "#cosmetics";
$('nav a[href="#shop"]').before(dbLink);
const dbSearch = el("input"); dbSearch.type = "search"; dbSearch.placeholder = "Search by name"; dbSearch.setAttribute("aria-label", "Search cosmetics");
function pick(label, options) {
  const s = el("select"); s.setAttribute("aria-label", label);
  s.append(new Option(label, ""), ...options.map(o => new Option(o[1], o[0])));
  s.onchange = () => loadDb(1);
  return s;
}
const dbType = pick("All types", []), dbRarity = pick("All rarities", []), dbSeason = pick("All seasons", []);
const dbSort = pick("Newest first", [["oldest", "Oldest first"], ["name", "A to Z"]]);
dbBar.append(dbSearch, dbType, dbRarity, dbSeason, dbSort);
const fill = (select, values) => { if (select.options.length === 1) select.append(...values.map(v => new Option(v, v))); };
let dbRequest = 0, dbWait;
async function loadDb(page) {
  const mine = ++dbRequest;
  dbNote.textContent = "Loading…";
  try {
    const query = new URLSearchParams({ q: dbSearch.value, type: dbType.value, rarity: dbRarity.value, season: dbSeason.value, sort: dbSort.value, page });
    const d = await (await fetch("/cosmetics?" + query)).json();
    if (mine !== dbRequest) return;
    fill(dbType, d.types); fill(dbRarity, d.rarities); fill(dbSeason, d.seasons);
    dbNote.textContent = !d.updated ? (d.error ? "The database is unavailable: " + d.error : "The database is still loading. Try again shortly.")
      : `${d.total} cosmetics · updated ${when(d.updated)}`;
    dbGrid.replaceChildren(...d.items.map(i => {
      const c = card({ ...i, category: i.type, foundAt: null }), more = el("div", "", "more");
      more.append(...[i.description, "Rarity: " + i.rarity, i.set && "Set: " + i.set, i.season && "Introduced: " + i.season, "ID: " + i.id].filter(Boolean).map(t => el("p", t)));
      c.lastChild.append(more);
      return c;
    }));
    const button = (text, to) => { const b = el("button", text); b.type = "button"; b.disabled = to < 1 || to > d.pages; b.onclick = () => loadDb(to); return b; };
    dbPager.replaceChildren(button("Previous", d.page - 1), el("span", `Page ${d.page} of ${d.pages}`), button("Next", d.page + 1));
  } catch { if (mine === dbRequest) dbNote.textContent = "Could not reach the server."; }
}
dbSearch.oninput = () => { clearTimeout(dbWait); dbWait = setTimeout(() => loadDb(1), 300); };
addEventListener("hashchange", () => { if (location.hash === "#cosmetics") loadDb(1); });
route(); markNav();
if (location.hash === "#cosmetics") loadDb(1);
