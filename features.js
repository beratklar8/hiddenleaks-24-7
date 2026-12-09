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

  const map = page("map", "Map"), zoom = el("input"), frame = el("div", "", "mapframe"), img = el("img"), stage = el("div", "", "mapstage"), find = field("Find a location"), places = el("div");
  zoom.type = "range"; zoom.min = 100; zoom.max = 400; zoom.value = 100; zoom.setAttribute("aria-label", "Zoom");
  img.alt = "Current Fortnite map"; img.style.width = "100%"; stage.append(img); frame.append(stage);
  map.append(zoom, frame, find, places);
  zoom.oninput = () => stage.style.width = zoom.value + "%";
  let pois = [];
  const drawPlaces = () => places.replaceChildren(...lines(pois.map(p => p.name).filter(n => n.toLowerCase().includes(find.value.toLowerCase()))));
  find.oninput = drawPlaces;
  // Clickable locations from fortnite-api.com /v1/map (real world coordinates).
  const R = 131072, panel = el("div", "", "panel"), layer = el("select"), kinds = el("select"), turn = el("button", "Fix marker orientation", "btn ghost");
  let turns = 0, spots = [], images = {};
  try { turns = Number(localStorage.getItem("hl-map-turn")) || 0; } catch {}
  layer.setAttribute("aria-label", "Map layer"); kinds.setAttribute("aria-label", "Location type"); turn.type = "button";
  layer.append(new Option("Map with names", "labelled"), new Option("Clean map", "blank"));
  kinds.append(new Option("All locations", ""), new Option("Named locations", "Named location"), new Option("Landmarks", "Landmark"), new Option("Vaults", "Vault"));
  panel.append(el("p", "Tap a marker for details. NPCs and bosses are not in any source I could verify, so none are shown."));
  map.insertBefore(el("div", "", "filters"), frame).append(layer, kinds, turn);
  frame.before(panel);
  const place = s => {
    const a = turns & 1 ? s.x : s.y, b = turns & 1 ? s.y : s.x;
    return [((turns & 2 ? R - a : R + a) / (2 * R)) * 100, ((turns & 4 ? R + b : R - b) / (2 * R)) * 100];
  };
  function drawPins() {
    stage.querySelectorAll(".pin").forEach(p => p.remove());
    if (images[layer.value]) img.src = images[layer.value];
    for (const s of spots.filter(x => !kinds.value || x.type === kinds.value)) {
      const pin = el("button", "", "pin " + s.type.split(" ")[0].toLowerCase()), [l, t] = place(s);
      pin.type = "button"; pin.style.left = l + "%"; pin.style.top = t + "%"; pin.setAttribute("aria-label", s.name);
      pin.onclick = () => panel.replaceChildren(el("h2", s.name), el("p", "Type: " + s.type), el("p", `World position: x ${s.x}, y ${s.y}, z ${s.z}`), el("p", "ID: " + s.id), el("p", "Source: fortnite-api.com /v1/map"));
      stage.append(pin);
    }
  }
  layer.onchange = kinds.onchange = drawPins;
  turn.onclick = () => { turns = (turns + 1) % 8; try { localStorage.setItem("hl-map-turn", turns); } catch {} drawPins(); };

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


  // Styles, shop dates, ratings and comments inside the cosmetic pop-up.
  new MutationObserver(async () => {
    const idLine = [...pop.querySelectorAll(".more p")].find(p => p.textContent.startsWith("ID: "));
    if (!idLine || idLine.dataset.loaded) return;
    idLine.dataset.loaded = "1";
    const id = idLine.textContent.slice(4), box = el("div"), community = el("div");
    idLine.after(box, community);
    try {
      const d = await json("/cosmetic?id=" + encodeURIComponent(id));
      if (d.error) box.append(el("p", d.error));
      if (d.introduction) box.append(el("p", "Introduced: " + d.introduction));
      box.append(el("p", d.shopHistory?.length ? `Last seen in the shop: ${new Date(d.shopHistory.at(-1)).toLocaleDateString()} (${d.shopHistory.length} appearances)` : "No shop appearances listed by the API."));
      const main = pop.querySelector("img");
      for (const v of d.variants || []) {
        box.append(el("h3", "Styles: " + v.channel));
        for (const o of v.options) {
          const b = el("button", o.name || "Style", "btn ghost"); b.type = "button";
          b.onclick = () => { if (main && String(o.image).startsWith("https://")) main.src = o.image; };
          box.append(b);
        }
      }
      if (!(d.variants || []).length && !d.error) box.append(el("p", "No extra styles listed by the API."));
    } catch { box.append(el("p", "Styles could not be loaded.")); }
    const hl = window.hl, note = el("p"), list = el("div");
    community.append(el("h3", "Community"), note, list);
    if (!hl?.db) return note.replaceChildren("Ratings and comments are not set up yet.");
    const refresh = async () => {
      try {
        const [r, c] = await Promise.all([hl.db.from("hl_ratings").select("stars").eq("cosmetic_id", id),
          hl.db.from("hl_comments").select("id, user_id, body, created_at").eq("cosmetic_id", id).order("created_at", { ascending: false }).limit(20)]);
        if (r.error || c.error) throw new Error((r.error || c.error).message);
        const avg = r.data.length ? (r.data.reduce((n, x) => n + x.stars, 0) / r.data.length).toFixed(1) : null;
        note.textContent = avg ? `Rating ${avg}/5 from ${r.data.length} vote(s)` : "No ratings yet.";
        const names = c.data.length ? Object.fromEntries((await hl.db.from("hl_profiles").select("id, username").in("id", [...new Set(c.data.map(x => x.user_id))])).data?.map(p => [p.id, p.username]) || []) : {};
        list.replaceChildren(...c.data.map(x => {
          const row = el("p", `${names[x.user_id] || "Player"}: ${x.body}`);
          if (hl.user?.id === x.user_id) { const del = el("button", "Delete"); del.onclick = async () => { await hl.db.from("hl_comments").delete().eq("id", x.id); refresh(); }; row.append(" ", del); }
          return row;
        }));
      } catch (e) { note.textContent = "Community unavailable: " + e.message; }
    };
    await refresh();
    if (!hl.user) return community.append(el("p", "Log in on the Account page to rate and comment."));
    const title = pop.querySelector("h3")?.textContent || "", wishBtn = el("button", "Wishlist", "btn ghost");
    wishBtn.type = "button";
    const owned = async () => ((await hl.db.from("hl_wishlist").select("name").eq("user_id", hl.user.id).eq("name", title)).data || []).length > 0;
    let on = await owned(); wishBtn.textContent = on ? "On wishlist (remove)" : "Add to wishlist";
    wishBtn.onclick = async () => {
      const e = (on ? await hl.db.from("hl_wishlist").delete().eq("user_id", hl.user.id).eq("name", title) : await hl.db.from("hl_wishlist").insert({ name: title })).error;
      if (e) note.textContent = e.message; else { on = !on; wishBtn.textContent = on ? "On wishlist (remove)" : "Add to wishlist"; }
    };
    community.append(wishBtn);
    const stars = el("select"), text = el("input"), send = el("button", "Post", "btn");
    stars.setAttribute("aria-label", "Your rating"); stars.append(new Option("Rate…", ""), ...[1, 2, 3, 4, 5].map(n => new Option(n + " star" + (n > 1 ? "s" : ""), n)));
    text.placeholder = "Write a comment"; text.maxLength = 500; text.setAttribute("aria-label", "Comment"); send.type = "button";
    stars.onchange = async () => { const e = (await hl.db.from("hl_ratings").upsert({ user_id: hl.user.id, cosmetic_id: id, stars: Number(stars.value) })).error; if (e) note.textContent = e.message; else refresh(); };
    send.onclick = async () => { if (!text.value.trim()) return; const e = (await hl.db.from("hl_comments").insert({ cosmetic_id: id, body: text.value.trim() })).error; if (e) note.textContent = e.message.includes("row-level") ? "Slow down: 3 comments per minute." : e.message; else { text.value = ""; refresh(); } };
    community.append(stars, text, send);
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
        spots = m.locations || []; images = m.images || {}; drawPins();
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
