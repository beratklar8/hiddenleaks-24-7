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
const ADMIN = process.env.ADMIN_PASSWORD || "";
const DAY = 86400000;
const fingerprint = i => nodeCrypto.createHash("sha1").update(JSON.stringify(
  [i.name, i.description, i.type?.value, i.rarity?.value, i.set?.value, i.images])).digest("hex");
Object.assign(status, { intervalMs: INTERVAL_MS, logs: saved?.logs || [], totalScans: saved?.totalScans || 0,
  totalChecked: saved?.totalChecked || 0, lastError: saved?.lastError || null, database: "Not checked yet",
  storage: process.env.DATA_DIR || DATA_DIR === "/var/data" ? "Persistent folder" : "Temporary: lost on restart",
  manualScan: Boolean(ADMIN) });
let hashes = saved?.hashes || {};
let scanning = false;
async function scan(trigger = "schedule") {
  if (scanning) return null;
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

// Manual scan, for the administrator only.
let failedLogins = [], lastManual = 0;
async function manualScan(req, res) {
  const send = (code, message) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify({ message })); };
  failedLogins = failedLogins.filter(t => Date.now() - t < 600000);
  if (!ADMIN) return send(503, "Set ADMIN_PASSWORD in Render to use Scan Now.");
  if (failedLogins.length >= 10) return send(429, "Too many wrong passwords. Wait 10 minutes.");
  const hash = v => nodeCrypto.createHash("sha256").update(String(v)).digest();
  if (!nodeCrypto.timingSafeEqual(hash(req.headers["x-admin-password"] || ""), hash(ADMIN))) { failedLogins.push(Date.now()); return send(401, "Wrong password."); }
  if (Date.now() - lastManual < 30000) return send(429, "Wait 30 seconds between manual scans.");
  lastManual = Date.now();
  const log = await scan("manual");
  send(200, !log ? "A scan is already running." : log.ok ? `Done: ${log.received} received, ${log.new} new, ${log.updated} changed.` : `Failed: ${log.error}`);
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
    extra.map = { ok: true, image: mapData.images?.pois || null, pois: names.map(name => ({ name, isNew: added.includes(name) })) };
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
  list.sort(p.get("sort") === "name" ? (a, b) => a.name.localeCompare(b.name)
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
    if (!restored) {
      const r = await fetch(`${SB_URL}/rest/v1/hl_scanner_state?id=eq.1&select=data`, { headers: sbHeaders(), signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error(`restore returned ${r.status}`);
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

const FILES = {
  "/account.js": ["account.js", "text/javascript"],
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
  const run = async () => { if (!restored) await syncState(); await scan(); await syncState(); };
  run();
  setInterval(run, INTERVAL_MS);
  scanExtra();
  loadCosmetics();
  setTimeout(saveShop, 30000);
  setInterval(saveShop, INTERVAL_MS);
  setInterval(scanExtra, INTERVAL_MS);
});
