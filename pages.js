// Jam Tracks, Creative islands and data pages (weapons, quests, Battle Pass, pro settings, lorebook).
(() => {
  const get = async url => { const r = await fetch(url); if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); };
  function page(id, title, intro) {
    const s = el("section"), a = el("a", title), bar = el("input"), note = el("p", intro, "note"), grid = el("div", "", "grid");
    s.dataset.page = id; a.href = "#" + id;
    bar.type = "search"; bar.placeholder = "Search"; bar.setAttribute("aria-label", "Search " + title);
    s.append(el("h1", title), note, bar, grid); $("#main").append(s); $('nav a[href="#about"]').before(a);
    return { s, bar, note, grid };
  }
  function listPage(id, title, intro, source, build) {
    const p = page(id, title, intro); let rows = [], loaded = false;
    const draw = () => {
      const t = p.bar.value.toLowerCase(), found = rows.filter(r => r.text.toLowerCase().includes(t));
      p.grid.replaceChildren(...(found.length ? found.slice(0, 120).map(r => r.card) : [el("p", loaded ? "No results." : "Loading…", "empty")]));
    };
    async function load() {
      if (loaded) return;
      try { const d = await build(await get(source), p); rows = d; loaded = true; } catch (e) { p.note.textContent = "Unavailable: " + e.message; loaded = true; }
      draw();
    }
    p.bar.oninput = draw;
    addEventListener("hashchange", () => { if (location.hash === "#" + id) load(); });
    if (location.hash === "#" + id) load();
  }
  const mins = s => Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");

  listPage("jam", "Jam Tracks", "Track data from fortnite-api.com. No audio is stored or played here.", "/tracks", (d, p) => {
    if (d.error) throw new Error(d.error);
    const genre = el("select"); genre.setAttribute("aria-label", "Genre");
    genre.append(new Option("All genres", ""), ...[...new Set(d.tracks.flatMap(t => t.genres))].sort().map(g => new Option(g, g)));
    genre.onchange = () => p.bar.oninput();
    p.bar.before(genre);
    p.note.textContent = d.tracks.length + " tracks" + (d.stale ? " (cached copy, the source is unreachable)" : "");
    const rows = d.tracks.map(t => {
      const c = card({ name: t.title, image: t.art, category: t.artist, foundAt: null }), more = el("div", "", "more");
      more.append(...[t.artist && "Artist: " + t.artist, t.album && "Album: " + t.album, t.year && "Year: " + t.year, t.bpm && "BPM: " + t.bpm,
        t.duration && "Length: " + mins(t.duration), t.genres.length && "Genres: " + t.genres.join(", ")].filter(Boolean).map(x => el("p", x)));
      c.lastChild.append(more);
      return { card: c, text: t.title + " " + t.artist + " " + t.album, genres: t.genres };
    });
    const all = rows;
    return new Proxy(all, { get: (r, k) => k === "filter" ? f => r.filter(x => (!genre.value || x.genres.includes(genre.value)) && f(x)) : r[k] });
  });

  listPage("creative", "Creative", "Island data from Epic's public Fortnite Ecosystem API. It provides no images or player counts here.", "/creative", (d, p) => {
    if (d.error) throw new Error(d.error);
    p.note.textContent = d.islands.length + " islands (first page of results)" + (d.stale ? ", cached copy" : "");
    return d.islands.map(i => {
      const c = el("article", "", "card"), body = el("div");
      body.append(el("h3", i.title), el("p", "Code: " + i.code), el("small", [i.creator && "Creator: " + i.creator, i.category, i.createdIn].filter(Boolean).join(" · ")),
        el("small", i.tags.join(", ")));
      c.append(el("div"), body);
      return { card: c, text: [i.title, i.code, i.creator, i.category, i.tags.join(" ")].join(" ") };
    });
  });

  const DATA = { weapons: "Weapons", quests: "Quests", battlepass: "Battle Pass", prosettings: "Pro Settings", lorebook: "Lorebook" };
  const EXT = new Set(["weapons", "quests", "battlepass"]);
  const row = i => {
    const c = card({ name: String(i.name || "Unnamed"), image: i.image, category: i.rarity || i.category || "", foundAt: null }), more = el("div", "", "more");
    more.append(...[i.description, ...Object.entries(i.stats || Object.fromEntries(Object.entries(i).filter(([k]) => !["name", "image", "category", "description", "rarity"].includes(k)))).map(([k, v]) => k + ": " + v)]
      .filter(Boolean).map(x => el("p", String(x))));
    c.lastChild.append(more);
    return { card: c, text: JSON.stringify(i) };
  };
  for (const [id, title] of Object.entries(DATA)) {
    listPage(id, title, "", EXT.has(id) ? `/ext/${id}` : `/data/${id}.json`, async (d, p) => {
      if (d.error && d.error !== "no-key") throw new Error(d.error);
      if (d.items?.length && d.source) { p.note.textContent = `${d.items.length} entries · source: ${d.source}${d.stale ? " (cached copy)" : ""}`; return d.items.map(row); }
      if (d.error === "no-key") d = await get(`/data/${id}.json`);
      const when = d.updated ? new Date(d.updated).toLocaleDateString() : null;
      p.note.textContent = d.items?.length ? `Source: ${d.source || "not stated"} · updated ${when || "date not stated"}`
        : "No verified data source is connected for this page yet, so nothing is shown. No data is invented.";
      return (d.items || []).map(row);
    });
  }
  route(); markNav();
})();
