const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const PORT = Number(process.env.PORT || 3000);
const API_URL = process.env.FORTNITE_API_URL || "https://fortnite-api.com/v2/cosmetics/new?language=en";
const INTERVAL_MS = Math.max(1, Number(process.env.SCAN_MINUTES) || 5) * 60 * 1000;
const DATA_DIR = process.env.DATA_DIR ||
  (fs.existsSync("/var/data") ? "/var/data" : path.join(os.tmpdir(), "hiddenleaks-data"));
fs.mkdirSync(DATA_DIR, { recursive: true });
const DATA_FILE = path.join(DATA_DIR, "baseline.json");

function readBaseline() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, "utf8")); } catch { return null; }
}
const saved = readBaseline();
const status = {
  state: "Starting", api: "Not checked yet", lastCheck: null, lastSuccess: saved?.savedAt || null,
  totalDiscovered: saved ? saved.totalDiscovered ?? saved.recent?.length ?? 0 : null,
  lastResult: "Waiting for first scan", newCount: null, totalTracked: null,
  intervalMs: INTERVAL_MS, source: API_URL, recent: saved?.recent || []
};

function flattenItems(payload) {
  const d = payload && payload.data;
  let out = [];
  if (Array.isArray(d)) out = d;
  else if (d && Array.isArray(d.items)) out = d.items;
  else if (d && d.items && typeof d.items === "object") {
    for (const v of Object.values(d.items)) {
      if (Array.isArray(v)) out.push(...v);
      else if (v && Array.isArray(v.items)) out.push(...v.items);
    }
  } else if (d && Array.isArray(d.br)) out = d.br;
  return out.filter(x => x && typeof x === "object");
}
// Same ID order as the original scanner, so an existing baseline stays valid.
const itemId = i => String(i.id || i.devName || i.name || i.displayName || JSON.stringify(i));
const itemName = i => String([i.name, i.displayName, i.title, i.devName].find(v => v && v !== "null") || "Unnamed Fortnite item").slice(0, 120);

function toDiscovery(i) {
  const img = i.images || {};
  const image = [img.icon, img.featured, img.smallIcon, img.large, img.small, i.albumArt]
    .find(u => typeof u === "string" && u.startsWith("https://")) || null;
  return { id: itemId(i), name: itemName(i), image,
    category: String(i.type?.value || (i.albumArt ? "track" : "other")).toLowerCase(),
    foundAt: new Date().toISOString() };
}

const nodeCrypto = require("node:crypto");
const DAY = 86400000;
const fingerprint = i => nodeCrypto.createHash("sha1").update(JSON.stringify(
  [i.name, i.description, i.type?.value, i.rarity?.value, i.set?.value, i.images])).digest("hex");
Object.assign(status, { intervalMs: INTERVAL_MS, logs: saved?.logs || [], totalScans: saved?.totalScans || 0,
  totalChecked: saved?.totalChecked || 0, lastError: saved?.lastError || null, database: "Not checked yet",
  storage: process.env.DATA_DIR || DATA_DIR === "/var/data" ? "Persistent folder" : "Temporary: lost on restart",
  manualScan: true });
let hashes = saved?.hashes || {};
let scanning = false;
async function scan(trigger = "schedule") {
  if (scanning || (SB_URL && SB_SECRET && !restored)) return null;
  scanning = true;
  status.state = "Checking";
  const start = Date.now();
  const log = { started: new Date().toISOString(), trigger, http: null, received: 0, existing: 0, new: 0, updated: 0, duplicates: 0, saved: 0, ok: false, error: null };
  try {
    status.api = "Unreachable";
    const res = await fetch(API_URL, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(20000) });
    log.http = res.status;
    if (!res.ok) { status.api = `Error ${res.status}`; throw new Error(`Fortnite API returned ${res.status}`); }
    const items = flattenItems(await res.json());
    if (!items.length) { status.api = "Unexpected response"; throw new Error("No items found; the source format may have changed."); }
    status.api = "Connected";
    const current = new Map(items.map(i => [itemId(i), i]));
    log.received = items.length;
    log.duplicates = items.length - current.size;
    const previous = readBaseline();
    const known = new Set(previous?.ids || []);
    let recent = status.recent;
    const nextHashes = { ...hashes };
    for (const [id, item] of current) {
      const print = fingerprint(item);
      // With an empty database (first run or after a restart), recover additions from the last 7 days.
      const recovered = !previous && Date.now() - Date.parse(item.added) < 7 * DAY;
      const isNew = previous ? !known.has(id) : recovered;
      const changed = !isNew && hashes[id] && hashes[id] !== print;
      if (known.has(id)) log.existing++;
      if (isNew) log.new++;
      if (changed) log.updated++;
      if (isNew || changed) {
        const old = recent.find(r => r.id === id);
        const entry = { ...toDiscovery(item), added: item.added || null, kind: isNew ? (recovered ? "recovered" : "new") : "updated" };
        if (old) { entry.foundAt = old.foundAt; entry.kind = old.kind; }
        if (changed) entry.changedAt = new Date().toISOString();
        recent = [entry, ...recent.filter(r => r.id !== id)];
      }
      nextHashes[id] = print;
    }
    recent = recent.slice(0, 2000);
    const totalDiscovered = (status.totalDiscovered || 0) + log.new;
    log.saved = log.new + log.updated;
    log.ok = true;
    const logs = [{ ...log, durationMs: Date.now() - start }, ...status.logs].slice(0, 30);
    const totalScans = status.totalScans + 1, totalChecked = status.totalChecked + items.length;
    status.database = "Write failed";
    fs.writeFileSync(DATA_FILE + ".tmp", JSON.stringify({ ids: [...new Set([...known, ...current.keys()])], hashes: nextHashes,
      recent, totalDiscovered, logs, totalScans, totalChecked, lastError: status.lastError, savedAt: new Date().toISOString() }));
    fs.renameSync(DATA_FILE + ".tmp", DATA_FILE);
    hashes = nextHashes;
    Object.assign(status, { database: "Connected (JSON file)", recent, totalDiscovered, logs, totalScans, totalChecked,
      newCount: log.new, totalTracked: current.size, lastSuccess: new Date().toISOString(), state: "Online" });
    status.feed = [...current.values()].map(i => ({ ...toDiscovery(i), foundAt: null, added: i.added || null }));
    status.lastResult = log.new || log.updated ? `${log.new} new and ${log.updated} changed item(s).`
      : `The API answered correctly with ${current.size} items. None are new or changed.`;
  } catch (e) {
    log.ok = false;
    log.error = e.message;
    status.totalScans++;
    status.logs = [{ ...log, durationMs: Date.now() - start }, ...status.logs].slice(0, 30);
    status.state = "Error";
    status.lastError = `${new Date().toISOString()} ${e.message}`;
    status.lastResult = `Scan failed: ${e.message}`;
  } finally {
    status.lastCheck = new Date().toISOString();
    scanning = false;
    console.log("scan", JSON.stringify(status.logs[0]));
  }
  return status.logs[0];
}

// Manual scan: open to everyone, limited to one per minute for the whole site.
let lastManual = 0;
async function manualScan(req, res) {
  const send = (code, message) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify({ message })); };
  if (Date.now() - lastManual < 60000) return send(429, "A manual scan was started less than a minute ago. Try again shortly.");
  lastManual = Date.now();
  const log = await scan("manual");
  send(200, !log ? (scanning ? "A scan is already running." : "Scan paused: the saved scanner data could not be read.")
    : log.ok ? `Done: ${log.received} received, ${log.new} new, ${log.updated} changed.` : `Failed: ${log.error}`);
}

// Official news and map names from the same public API.
const NEWS_URL = process.env.NEWS_URL || "https://fortnite-api.com/v2/news?language=en";
const MAP_URL = process.env.MAP_URL || "https://fortnite-api.com/v1/map?language=en";
const POI_FILE = path.join(DATA_DIR, "pois.json");
const extra = { news: { ok: null, items: [] }, map: { ok: null, pois: [] } };
async function getData(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`${res.status}`);
  return (await res.json()).data;
}
const SERVER_URL = process.env.SERVER_URL || "https://status.epicgames.com/api/v2/summary.json";
const SHOP_URL = process.env.SHOP_URL || "https://fortnite-api.com/v2/shop?language=en";
async function scanExtra() {
  try {
    const entries = (await getData(SHOP_URL))?.entries || [];
    const items = entries.map(e => {
      const i = e.brItems?.[0] || e.cars?.[0] || e.instruments?.[0] || e.tracks?.[0] || {};
      return { name: e.bundle?.name || i.name || i.title, price: e.finalPrice, was: e.regularPrice,
        image: e.bundle?.image || e.newDisplayAsset?.renderImages?.[0]?.image || i.images?.icon || i.images?.large || i.albumArt || null };
    }).filter(i => i.name);
    if (!items.length) throw new Error("empty shop");
    extra.shop = { ok: true, items };
  } catch (e) { extra.shop = { ok: false, items: [] }; console.error("Shop failed:", e.message); }
  try {
    const res = await fetch(SERVER_URL, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`${res.status}`);
    const body = await res.json();
    const all = body.components || [];
    const group = all.find(c => c.group && c.name === "Fortnite");
    const parts = all.filter(c => group && c.group_id === group.id);
    if (!parts.length) throw new Error("Fortnite not found");
    const planned = (body.scheduled_maintenances || []).map(m => ({ name: m.name, from: m.scheduled_for }));
    const incidents = (body.incidents || []).map(i => ({ name: i.name, status: i.status }));
    extra.servers = { ok: true, planned, incidents, checked: new Date().toISOString(), parts: parts.map(c => ({ name: c.name, status: c.status })) };
  } catch (e) { extra.servers = { ok: false }; console.error("Server status failed:", e.message); }
  try {
    const d = await getData(NEWS_URL);
    const items = ["br", "creative", "stw"].flatMap(k => d?.[k]?.motds || d?.[k]?.messages || []);
    extra.news = { ok: true, items: items.map(n => ({ title: String(n.title || "News"), text: String(n.body || ""), image: n.image || null })) };
  } catch (e) { extra.news.ok = false; console.error("News failed:", e.message); }
  try {
    const mapData = await getData(MAP_URL);
    const names = [...new Set((mapData?.pois || []).map(p => p.name).filter(Boolean))];
    if (!names.length) throw new Error("no locations");
    let store = null;
    try { store = JSON.parse(fs.readFileSync(POI_FILE, "utf8")); } catch {}
    const seen = store?.seen || names;
    const added = (store?.added || []).concat(names.filter(n => !seen.includes(n)));
    fs.writeFileSync(POI_FILE, JSON.stringify({ seen: [...new Set([...seen, ...names])], added }));
    const kind = p => /UnNamedPOI\.Landmark/.test(p.id || "") ? (/vault/i.test(p.name) ? "Vault" : "Landmark") : "Named location";
    const locations = (mapData.pois || []).filter(p => p.name && Number.isFinite(p.location?.x) && Number.isFinite(p.location?.y))
      .map(p => ({ id: String(p.id), name: String(p.name), type: kind(p), x: Math.round(p.location.x), y: Math.round(p.location.y), z: Math.round(p.location.z || 0) }));
    extra.map = { ok: true, locations, images: { labelled: mapData.images?.pois || null, blank: mapData.images?.blank || null }, image: mapData.images?.pois || null, pois: names.map(name => ({ name, isNew: added.includes(name) })) };
  } catch (e) { extra.map.ok = false; console.error("Map failed:", e.message); }
}

// Cosmetics database: cached on the server, refreshed every 6 hours, sent to browsers one page at a time.
const ALL_URL = process.env.COSMETICS_URL || "https://fortnite-api.com/v2/cosmetics/br?language=en";
const cosmetics = { list: [], updated: null, error: null };
async function loadCosmetics() {
  try {
    const res = await fetch(ALL_URL, { signal: AbortSignal.timeout(90000) });
    if (!res.ok) throw new Error(`API returned ${res.status}`);
    const items = (await res.json()).data;
    if (!Array.isArray(items) || !items.length) throw new Error("No cosmetics in the response");
    cosmetics.list = [...new Map(items.map(i => [i.id, {
      id: i.id, name: itemName(i), description: i.description || "", type: i.type?.value || "other", rarity: i.rarity?.value || "unknown",
      set: i.set?.value || "", season: i.introduction ? `C${i.introduction.chapter} S${i.introduction.season}` : "",
      added: i.added || "", image: i.images?.icon || i.images?.smallIcon || null }])).values()];
    Object.assign(cosmetics, { updated: new Date().toISOString(), error: null });
  } catch (e) { cosmetics.error = e.message; console.error("Cosmetics failed:", e.message); }
  setTimeout(loadCosmetics, cosmetics.error ? 600000 : 21600000);
}
function findCosmetics(query, res) {
  const p = new URLSearchParams(query), q = (p.get("q") || "").toLowerCase().slice(0, 60);
  const list = cosmetics.list.filter(i => i.name.toLowerCase().includes(q) &&
    ["type", "rarity", "season", "set"].every(k => !p.get(k) || i[k] === p.get(k)));
  const favs = i => popularity.favs.get(i.name) || 0, stars = i => popularity.rated.get(i.id)?.avg || 0;
  list.sort(p.get("sort") === "favs" ? (a, b) => favs(b) - favs(a) || b.added.localeCompare(a.added)
    : p.get("sort") === "rated" ? (a, b) => stars(b) - stars(a) || (popularity.rated.get(b.id)?.votes || 0) - (popularity.rated.get(a.id)?.votes || 0)
    : p.get("sort") === "name" ? (a, b) => a.name.localeCompare(b.name)
    : p.get("sort") === "oldest" ? (a, b) => a.added.localeCompare(b.added) : (a, b) => b.added.localeCompare(a.added));
  const pages = Math.max(1, Math.ceil(list.length / 48));
  const page = Math.min(pages, Math.max(1, Math.floor(Number(p.get("page"))) || 1));
  const values = k => [...new Set(cosmetics.list.map(i => i[k]).filter(Boolean))].sort();
  res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify({ total: list.length, page, pages, updated: cosmetics.updated, error: cosmetics.error,
    items: list.slice((page - 1) * 48, page * 48), types: values("type"), rarities: values("rarity"), seasons: values("season") }));
}

// Player statistics (needs a free fortnite-api.com key) and daily Item Shop history.
const API_KEY = process.env.FORTNITE_API_KEY || "";
const STATS_URL = process.env.STATS_URL || "https://fortnite-api.com/v2/stats/br/v2";
const SHOP_FILE = path.join(DATA_DIR, "shop-history.json");
const readShop = () => { try { return JSON.parse(fs.readFileSync(SHOP_FILE, "utf8")); } catch { return {}; } };
function saveShop() {
  if (!extra.shop?.ok) return;
  try {
    const all = { ...readShop(), [new Date().toISOString().slice(0, 10)]: extra.shop.items.map(i => ({ name: i.name, price: i.price })) };
    fs.writeFileSync(SHOP_FILE, JSON.stringify(Object.fromEntries(Object.entries(all).sort().slice(-30))));
  } catch (e) { console.error("Shop history failed:", e.message); }
}
let statCalls = [];
async function player(query, res) {
  const send = (code, body) => { res.writeHead(code, { "content-type": "application/json; charset=utf-8" }); res.end(JSON.stringify(body)); };
  const name = (new URLSearchParams(query).get("name") || "").trim().slice(0, 40);
  if (!API_KEY) return send(503, { message: "Player statistics are not set up: the site owner must add FORTNITE_API_KEY." });
  if (!name) return send(400, { message: "Enter an Epic display name." });
  statCalls = statCalls.filter(t => Date.now() - t < 60000);
  if (statCalls.length >= 20) return send(429, { message: "Too many searches. Try again in a minute." });
  statCalls.push(Date.now());
  try {
    const r = await fetch(`${STATS_URL}?name=${encodeURIComponent(name)}`, { headers: { Authorization: API_KEY }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) return send(r.status, { message: r.status === 403 ? "This player's statistics are private." : r.status === 404 ? "Player not found." : `Statistics API returned ${r.status}.` });
    send(200, { stats: (await r.json()).data?.stats?.all || {} });
  } catch { send(502, { message: "The statistics service could not be reached." }); }
}

// Supabase: the publishable key goes to browsers (protected by RLS); the secret key stays on the server.
const SB_URL = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const SB_PUBLIC = process.env.SUPABASE_ANON_KEY || "";
const SB_SECRET = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const isSecret = k => k.startsWith("sb_secret_") || Buffer.from(k.split(".")[1] || "", "base64").toString().includes("service_role");
const sbHeaders = () => ({ apikey: SB_SECRET, "content-type": "application/json", ...(SB_SECRET.startsWith("sb_") ? {} : { authorization: `Bearer ${SB_SECRET}` }) });
let restored = false, uploaded = null;
// Keep a copy of the scanner data in Supabase so it survives restarts.
async function syncState() {
  if (!SB_URL || !SB_SECRET) return;
  try {
    if (!isSecret(SB_SECRET)) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not a secret key. Copy the secret (service_role) key from Supabase, not the publishable/anon key");
    if (!restored) {
      const r = await fetch(`${SB_URL}/rest/v1/hl_scanner_state?id=eq.1&select=data`, { headers: sbHeaders(), signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? `Supabase refused the key (HTTP ${r.status}). Check SUPABASE_SERVICE_ROLE_KEY and run supabase.sql` : `restore returned ${r.status}`);
      const [row] = await r.json();
      // Take the longer history, so a temporary outage cannot overwrite the saved copy.
      if (row && (row.data.totalScans || 0) > (readBaseline()?.totalScans || 0)) {
        const d = row.data;
        fs.writeFileSync(DATA_FILE, JSON.stringify(d));
        hashes = d.hashes || {};
        for (const k of ["recent", "logs", "totalScans", "totalChecked", "totalDiscovered", "lastError"]) if (d[k] !== undefined) status[k] = d[k];
      }
      restored = true;
      return;
    }
    const data = readBaseline();
    if (!data || data.savedAt === uploaded) return;
    const r = await fetch(`${SB_URL}/rest/v1/hl_scanner_state`, { method: "POST", signal: AbortSignal.timeout(15000),
      headers: { ...sbHeaders(), prefer: "resolution=merge-duplicates" }, body: JSON.stringify({ id: 1, data, updated_at: new Date().toISOString() }) });
    if (!r.ok) throw new Error(`save returned ${r.status}`);
    uploaded = data.savedAt;
    status.database = "Connected (Supabase)";
    status.storage = "Supabase";
  } catch (e) { status.database = "Supabase error: " + e.message; console.error(status.database); }
}

// One cosmetic with its styles and shop dates, cached for an hour.
const COSMETIC_URL = process.env.COSMETIC_URL || "https://fortnite-api.com/v2/cosmetics/br/";
const detailCache = new Map();
async function cosmeticDetail(query, res) {
  const id = new URLSearchParams(query).get("id") || "";
  const send = body => { res.writeHead(200, { "content-type": "application/json; charset=utf-8" }); res.end(JSON.stringify(body)); };
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) return send({});
  const hit = detailCache.get(id);
  if (hit && Date.now() - hit.at < 3600000) return send(hit.body);
  try {
    const r = await fetch(COSMETIC_URL + id + "?language=en", { signal: AbortSignal.timeout(15000) });
    if (!r.ok) return send({ error: `API returned ${r.status}` });
    const d = (await r.json()).data || {};
    const body = { introduction: d.introduction?.text || "", shopHistory: (d.shopHistory || []).slice(-30), images: d.images?.icon || null,
      variants: (d.variants || []).map(v => ({ channel: v.channel, options: (v.options || []).map(o => ({ name: o.name, image: o.image })) })) };
    if (detailCache.size > 300) detailCache.clear();
    detailCache.set(id, { at: Date.now(), body });
    send(body);
  } catch { send({ error: "The cosmetic service could not be reached." }); }
}

// Jam Tracks (fortnite-api.com) and Creative islands (Epic's public Ecosystem API), cached on the server.
const cache = {};
const friendly = m => /fetch failed|timeout|aborted|ECONN|ENOTFOUND/i.test(m) ? "The data source could not be reached right now." : m;
async function cached(key, ttl, load) {
  const hit = cache[key];
  if (hit && Date.now() - hit.at < ttl) return hit.body;
  try { cache[key] = { at: Date.now(), body: await load() }; }
  catch (e) { return hit?.body ? { ...hit.body, stale: true } : { error: friendly(e.message) }; }
  return cache[key].body;
}
const JAM_URLS = process.env.JAM_URL ? [process.env.JAM_URL] : ["https://fortnite-api.com/v2/cosmetics/tracks?language=en", "https://fortnite-api.com/v2/cosmetics?language=en"];
const CREATIVE_URL = process.env.CREATIVE_URL || "https://api.fortnite.com/ecosystem/v1/islands";
const getJson = async url => { const r = await fetch(url, { signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(`Source returned ${r.status}`); return r.json(); };
const jamTracks = () => cached("jam", 21600000, async () => {
  let d = null, tried = [];
  for (const url of JAM_URLS) {
    try { const p = (await getJson(url)).data; const list = Array.isArray(p) ? p : p?.tracks; if (Array.isArray(list) && list.length) { d = list; break; } tried.push("empty"); }
    catch (e) { tried.push(friendly(e.message)); }
  }
  if (!d) throw new Error("No tracks from any source (" + tried.join("; ") + ")");
  return { tracks: d.map(t => ({ id: t.id, title: String(t.title || t.devName || "Unknown"), artist: t.artist || "", album: t.album || "", year: t.releaseYear || "",
    bpm: t.bpm || "", duration: t.duration || 0, genres: t.genres || [], art: t.albumArt || null, added: t.added || "" })) };
});
const creativeIslands = () => cached("creative", 600000, async () => {
  const p = await getJson(CREATIVE_URL), list = Array.isArray(p) ? p : p.data || p.islands || p.results;
  if (!Array.isArray(list)) throw new Error("Unexpected response format from the Creative API");
  return { islands: list.slice(0, 200).map(i => ({ code: String(i.code || ""), title: String(i.title || i.displayName || i.code || ""), creator: i.creatorCode || "",
    category: i.category || "", createdIn: i.createdIn || "", tags: Array.isArray(i.tags) ? i.tags.slice(0, 6) : [] })) };
});
// Popularity from your own users: counts only.
const popularity = { favs: new Map(), rated: new Map() };
async function loadPopularity() {
  if (!SB_URL || !SB_SECRET) return;
  try {
    const call = async fn => { const r = await fetch(`${SB_URL}/rest/v1/rpc/${fn}`, { method: "POST", headers: sbHeaders(), body: "{}", signal: AbortSignal.timeout(15000) }); if (!r.ok) throw new Error(`${fn} returned ${r.status}`); return r.json(); };
    popularity.favs = new Map((await call("hl_fav_counts")).map(r => [r.name, Number(r.total)]));
    popularity.rated = new Map((await call("hl_rating_avgs")).map(r => [r.cosmetic_id, { avg: Number(r.avg_stars), votes: Number(r.votes) }]));
  } catch (e) { console.error("Popularity failed:", e.message); }
}
// Weapons, quests and Battle Pass come from fortniteapi.io and need a free key (server-side only).
const IO_KEY = process.env.FORTNITEAPI_IO_KEY || "";
const IO = { weapons: "https://fortniteapi.io/v1/loot/list?lang=en", quests: "https://fortniteapi.io/v2/challenges?season=current&lang=en", battlepass: "https://fortniteapi.io/v2/battlepass?season=current&lang=en" };
function leafArrays(v, depth = 0, out = []) {
  if (Array.isArray(v)) {
    const objs = v.filter(o => o && typeof o === "object" && !Array.isArray(o));
    const nested = objs.some(o => Object.values(o).some(x => Array.isArray(x) && x.some(y => y && typeof y === "object" && (y.name || y.title))));
    if (objs.length && !nested && objs.some(o => o.name || o.title)) out.push(...objs);
    else if (depth < 4) v.forEach(x => leafArrays(x, depth + 1, out));
  } else if (v && typeof v === "object" && depth < 4) Object.values(v).forEach(x => leafArrays(x, depth + 1, out));
  return out;
}
const flat = (o, out = {}, prefix = "") => {
  for (const [k, v] of Object.entries(o || {})) {
    if (/^(id|name|title|description|images?|icon|rarity|tags|gameplayTags)$/i.test(k) && !prefix) continue;
    if (v && typeof v === "object" && !Array.isArray(v) && prefix.length < 12) flat(v, out, prefix + k + ".");
    else if ((typeof v === "number" || typeof v === "boolean" || (typeof v === "string" && v.length < 60)) && !/^(https?:)/.test(String(v))) out[prefix + k] = v;
  }
  return out;
};
function normalize(raw) {
  const seen = new Set(), items = [];
  for (const o of leafArrays(raw)) {
    const name = String(o.name || o.title || "").slice(0, 120), key = String(o.id || name);
    if (!name || seen.has(key)) continue;
    seen.add(key);
    const image = [o.images?.icon, o.images?.featured, o.image, o.icon, o.images?.background].find(u => typeof u === "string" && u.startsWith("https://")) || null;
    items.push({ name, description: String(o.description || o.desc || "").slice(0, 400), rarity: String(o.rarity?.name || o.rarity?.id || (typeof o.rarity === "string" ? o.rarity : "") || ""),
      image, stats: Object.fromEntries(Object.entries(flat(o)).slice(0, 14)) });
  }
  return items.slice(0, 600);
}
const external = id => cached("io-" + id, 3600000, async () => {
  if (!IO_KEY) return { error: "no-key" };
  const r = await fetch(IO[id], { headers: { Authorization: IO_KEY }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`fortniteapi.io returned ${r.status}${r.status === 401 || r.status === 403 ? " (check FORTNITEAPI_IO_KEY)" : ""}`);
  const items = normalize(await r.json());
  if (!items.length) throw new Error("The source answered, but no items could be read from it");
  return { items, source: "fortniteapi.io" };
});
const dataPages = ["weapons", "quests", "battlepass", "prosettings", "lorebook"];

const FILES = {
  "/account.js": ["account.js", "text/javascript"],
  "/pages.js": ["pages.js", "text/javascript"],
  "/features.js": ["features.js", "text/javascript"],
  "/updates.json": ["updates.json", "application/json"],
  "/": ["index.html", "text/html"], "/index.html": ["index.html", "text/html"],
  "/styles.css": ["styles.css", "text/css"], "/site.js": ["site.js", "text/javascript"],
  "/logo.svg": ["logo.svg", "image/svg+xml"]
};
http.createServer((req, res) => {
  const url = req.url.split("?")[0];
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("referrer-policy", "no-referrer");
  if (url === "/status") {
    res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    return res.end(JSON.stringify(status));
  }
  if (url === "/scan" && req.method === "POST") return manualScan(req, res);
  if (url === "/config") {
    const ok = SB_URL && SB_PUBLIC && !isSecret(SB_PUBLIC);
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    return res.end(JSON.stringify(ok ? { url: SB_URL, key: SB_PUBLIC } : {}));
  }
  if (url.startsWith("/ext/") && IO[url.slice(5)]) {
    return external(url.slice(5)).then(body => { res.writeHead(200, { "content-type": "application/json; charset=utf-8" }); res.end(JSON.stringify(body)); });
  }
  if (url === "/tracks" || url === "/creative") {
    return (url === "/tracks" ? jamTracks() : creativeIslands()).then(body => { res.writeHead(200, { "content-type": "application/json; charset=utf-8" }); res.end(JSON.stringify(body)); });
  }
  if (url.startsWith("/data/") && dataPages.includes(url.slice(6, -5)) && url.endsWith(".json")) {
    return fs.readFile(path.join(__dirname, "data", url.slice(6)), (err, d) => { res.writeHead(200, { "content-type": "application/json" }); res.end(err ? "{}" : d); });
  }
  if (url === "/cosmetic") return cosmeticDetail(req.url.split("?")[1], res);
  if (url === "/player") return player(req.url.split("?")[1], res);
  if (url === "/shop-history") { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify(readShop())); }
  if (url === "/cosmetics") return findCosmetics(req.url.split("?")[1], res);
  if (url === "/extra") {
    res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    return res.end(JSON.stringify(extra));
  }
  const file = Object.hasOwn(FILES, url) && FILES[url];
  if (!file) { res.writeHead(404); return res.end("Not found"); }
  const nested = path.join(__dirname, file[0]);
  fs.readFile(fs.existsSync(nested) ? nested : path.join(__dirname, file[0]), (err, data) => {
    if (err) { res.writeHead(500); return res.end("File missing"); }
    res.writeHead(200, { "content-type": `${file[1]}; charset=utf-8`, "cache-control": "no-cache" });
    res.end(data);
  });
}).listen(PORT, () => {
  console.log(`HIDDENLEAKS listening on port ${PORT}`);
  // Restore before the first scan, then scan and save a copy.
  let retry;
  const run = async () => {
    if (SB_URL && SB_SECRET && !restored) {
      await syncState();
      if (!restored) {
        Object.assign(status, { state: "Error", lastCheck: new Date().toISOString(),
          lastResult: `Scan paused so nothing is wrongly marked as new. Saved scanner data is unreachable: ${status.database}` });
        status.lastError = `${status.lastCheck} ${status.database}`;
        clearTimeout(retry); retry = setTimeout(run, 60000);
        return;
      }
    }
    await scan(); await syncState();
  };
  run();
  setInterval(run, INTERVAL_MS);
  scanExtra();
  loadCosmetics();
  loadPopularity();
  setInterval(loadPopularity, 600000);
  setTimeout(saveShop, 30000);
  setInterval(saveShop, INTERVAL_MS);
  setInterval(scanExtra, INTERVAL_MS);
});
