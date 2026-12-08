// Search, map, locker, player statistics, notifications and shop history.
(() => {
  const json = async url => (await fetch(url)).json();
  function page(id, title) {
    const s = el("section"), a = el("a", title);
    s.dataset.page = id; s.append(el("h1", title)); $("#main").append(s);
    a.href = "#" + id; $('nav a[href="#about"]').before(a);
    return s;
  }
  function field(label) { const i = el("input"); i.type = "search"; i.placeholder = label; i.setAttribute("aria-label", label); return i; }
  const lines = list => list.map(t => el("p", t));
  const item = i => card({ ...i, category: i.type || i.category, foundAt: i.foundAt || null });

  const search = page("search", "Search"), q = field("Search everything"), out = el("div");
  search.append(q, out);
  let wait, latest = 0;
  q.oninput = () => { clearTimeout(wait); wait = setTimeout(async () => {
    const term = q.value.trim().toLowerCase(), mine = ++latest;
    if (term.length < 2) return out.replaceChildren(el("p", "Type at least 2 letters."));
    try {
      const [c, x] = await Promise.all([json("/cosmetics?q=" + encodeURIComponent(term)), json("/extra")]);
      if (mine !== latest) return;
      const grid = el("div", "", "grid"); grid.append(...c.items.slice(0, 12).map(item));
      const places = x.map.pois.filter(p => p.name.toLowerCase().includes(term)).map(p => p.name);
      const news = x.news.items.filter(n => (n.title + n.text).toLowerCase().includes(term)).map(n => n.title);
      out.replaceChildren(el("h2", `Cosmetics (${c.total})`), grid, el("h2", "Locations"), ...lines(places.length ? places : ["No match"]),
        el("h2", "News"), ...lines(news.length ? news : ["No match"]));
    } catch { out.replaceChildren(el("p", "Search is unavailable right now.")); }
  }, 300); };

  const map = page("map", "Map"), zoom = el("input"), frame = el("div", "", "mapframe"), img = el("img"), find = field("Find a location"), places = el("div");
  zoom.type = "range"; zoom.min = 100; zoom.max = 400; zoom.value = 100; zoom.setAttribute("aria-label", "Zoom");
  img.alt = "Current Fortnite map"; img.style.width = "100%"; frame.append(img);
  map.append(zoom, frame, find, places);
  zoom.oninput = () => img.style.width = zoom.value + "%";
  let pois = [];
  const drawPlaces = () => places.replaceChildren(...lines(pois.map(p => p.name).filter(n => n.toLowerCase().includes(find.value.toLowerCase()))));
  find.oninput = drawPlaces;

  const locker = page("locker", "Locker"), mine = el("div", "", "grid"), note = el("p", "Favourites are saved on this device only. Tap an item to remove it.", "note");
  locker.append(note, mine);
  async function loadLocker() {
    let names = [];
    try { names = JSON.parse(localStorage.getItem("hl-fav")) || []; } catch {}
    if (!names.length) return mine.replaceChildren(el("p", "No favourites yet. Tap any item and choose Favourite.", "empty"));
    const found = await Promise.all(names.slice(0, 40).map(async n => {
      try { return (await json("/cosmetics?q=" + encodeURIComponent(n))).items.find(i => i.name === n) || { name: n }; } catch { return { name: n }; }
    }));
    mine.replaceChildren(...found.map(item));
  }

  const stats = page("stats", "Player Stats"), who = field("Epic display name"), go = el("button", "Search", "btn"), result = el("div", "", "stats");
  go.type = "button"; stats.append(who, go, result);
  go.onclick = async () => {
    result.replaceChildren(el("p", "Searching…"));
    try {
      const d = await json("/player?name=" + encodeURIComponent(who.value));
      if (!d.stats) return result.replaceChildren(el("p", d.message));
      result.replaceChildren(...["overall", "solo", "duo", "squad"].filter(m => d.stats[m]).map(m => {
        const box = el("div"), s = d.stats[m];
        box.append(el("h2", m), ...lines(["Wins: " + s.wins, "Kills: " + s.kills, "K/D: " + s.kd, "Win rate: " + s.winRate + "%", "Matches: " + s.matches]));
        return box;
      }));
    } catch { result.replaceChildren(el("p", "Could not reach the server.")); }
  };

  const alerts = page("alerts", "Notifications"), list = el("div", "", "grid"), badge = $('nav a[href="#alerts"]');
  alerts.append(el("p", "New discoveries since your last visit to this page, on this device.", "note"), list);
  const seen = () => { try { return localStorage.getItem("hl-seen") || ""; } catch { return ""; } };
  const prefs = () => { try { return JSON.parse(localStorage.getItem("hl-prefs")) || {}; } catch { return {}; } };
  const wants = kind => prefs()[kind] !== false;
  for (const [key, text] of [["new", "New discoveries"], ["changed", "Changed cosmetics"]]) {
    const label = el("label"), box = el("input");
    box.type = "checkbox"; box.checked = wants(key);
    box.onchange = () => { try { localStorage.setItem("hl-prefs", JSON.stringify({ ...prefs(), [key]: box.checked })); } catch {} checkAlerts(); };
    label.append(box, " " + text + " ");
    list.before(label);
  }
  async function checkAlerts() {
    try {
      const unread = (await json("/status")).recent.filter(r => (r.changedAt || r.foundAt) > seen() && wants(r.changedAt ? "changed" : "new"));
      if (location.hash === "#alerts") {
        list.replaceChildren(...(unread.length ? unread.slice(0, 48).map(item) : [el("p", "Nothing new.", "empty")]));
        try { localStorage.setItem("hl-seen", new Date().toISOString()); } catch {}
        badge.textContent = "Notifications";
      } else badge.textContent = unread.length ? `Notifications (${unread.length})` : "Notifications";
    } catch {}
  }

  // Discovery history with search, sorting, IDs and change dates.
  const past = page("history", "History"), term = field("Search name or ID"), order = el("select"), rows = el("div", "", "grid");
  order.setAttribute("aria-label", "Sort");
  order.append(new Option("Newest first", "new"), new Option("Oldest first", "old"), new Option("A to Z", "az"));
  past.append(term, order, rows);
  let records = [];
  function drawPast() {
    const t = term.value.toLowerCase();
    const found = records.filter(r => (r.name + r.id).toLowerCase().includes(t)).sort((a, b) => order.value === "az" ? a.name.localeCompare(b.name)
      : order.value === "old" ? a.foundAt.localeCompare(b.foundAt) : b.foundAt.localeCompare(a.foundAt));
    rows.replaceChildren(...(found.length ? found.slice(0, 100).map(r => {
      const c = item(r);
      c.lastChild.append(el("small", "ID: " + r.id), el("small", r.changedAt ? "Changed " + when(r.changedAt) : "Type: " + (r.kind || "new")));
      return c;
    }) : [el("p", "No records.", "empty")]));
  }
  term.oninput = order.onchange = drawPast;

  // Locker presets: build from favourites, save on this device and share as a link.
  const SLOTS = ["outfit", "backpack", "pickaxe", "glider", "emote"];
  const form = el("div", "", "filters"), saved = el("div"), shared = el("p", "", "note"), title = el("input"), save = el("button", "Save preset", "btn");
  title.placeholder = "Preset name"; title.setAttribute("aria-label", "Preset name"); save.type = "button";
  const picks = SLOTS.map(slot => { const s = el("select"); s.setAttribute("aria-label", slot); return s; });
  form.append(title, ...picks, save);
  locker.append(el("h2", "Presets"), shared, form, saved);
  const presets = () => { try { return JSON.parse(localStorage.getItem("hl-presets")) || []; } catch { return []; } };
  const store = list => { try { localStorage.setItem("hl-presets", JSON.stringify(list)); } catch {} drawPresets(); };
  const describe = p => p.name + ": " + (p.items.filter(Boolean).join(", ") || "empty");
  function drawPresets() {
    saved.replaceChildren(...presets().map((p, n) => {
      const row = el("p", describe(p) + " "), share = el("button", "Copy link"), remove = el("button", "Delete");
      share.onclick = async () => {
        const link = location.origin + "/?preset=" + encodeURIComponent(JSON.stringify(p)) + "#locker";
        try { await navigator.clipboard.writeText(link); share.textContent = "Copied"; } catch { shared.textContent = link; }
      };
      remove.onclick = () => store(presets().filter((_, i) => i !== n));
      row.append(share, remove);
      return row;
    }));
  }
  save.onclick = () => store([...presets(), { name: title.value.slice(0, 40) || "My preset", items: picks.map(s => s.value) }]);
  async function fillPicks(names) {
    const found = await Promise.all(names.slice(0, 40).map(async n => (await json("/cosmetics?q=" + encodeURIComponent(n))).items.find(i => i.name === n)));
    picks.forEach((s, n) => s.replaceChildren(new Option("Choose " + SLOTS[n], ""), ...found.filter(i => i?.type === SLOTS[n]).map(i => new Option(i.name, i.name))));
  }
  try {
    const p = JSON.parse(new URLSearchParams(location.search).get("preset"));
    if (p && Array.isArray(p.items)) shared.textContent = "Shared preset " + describe({ name: String(p.name), items: p.items.slice(0, 5).map(String) });
  } catch {}
  drawPresets();

  // Related cosmetics from the same set, inside the item pop-up.
  const pop = $(".pop");
  new MutationObserver(async () => {
    const set = [...pop.querySelectorAll(".more p")].find(p => p.textContent.startsWith("Set: "));
    if (!set || set.dataset.done) return;
    set.dataset.done = "1";
    try {
      const d = await json("/cosmetics?set=" + encodeURIComponent(set.textContent.slice(5)));
      set.after(el("p", "Related: " + d.items.map(i => i.name).join(", ")));
    } catch {}
  }).observe(pop, { childList: true, subtree: true });

  const history = el("div");
  $('[data-page="shop"]').append(el("h2", "Earlier shops"), history);
  async function open() {
    if (location.hash === "#locker") {
      loadLocker();
      try { fillPicks(JSON.parse(localStorage.getItem("hl-fav")) || []).catch(() => {}); } catch {}
    }
    if (location.hash === "#history") json("/status").then(s => { records = s.recent; drawPast(); }).catch(() => rows.replaceChildren(el("p", "Unavailable.")));
    if (location.hash === "#alerts") checkAlerts();
    try {
      if (location.hash === "#map") {
        const m = (await json("/extra")).map;
        pois = m.pois; drawPlaces();
        if (m.image) img.src = m.image; else img.alt = "The map is unavailable right now.";
      }
      if (location.hash === "#shop") {
        const days = Object.entries(await json("/shop-history")).reverse();
        history.replaceChildren(...(days.length ? days.map(([day, items]) => {
          const d = el("details"); d.append(el("summary", `${day} (${items.length} offers)`), ...lines(items.map(i => `${i.name}: ${i.price} V-Bucks`))); return d;
        }) : [el("p", "No shops saved yet.")]));
      }
    } catch {}
  }
  addEventListener("hashchange", open);
  route(); markNav(); open(); checkAlerts(); setInterval(checkAlerts, 60000);
})();
