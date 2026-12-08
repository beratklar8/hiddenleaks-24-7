const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const PORT = Number(process.env.PORT || 3000);
const API_URL = process.env.FORTNITE_API_URL || "https://fortnite-api.com/v2/cosmetics/new?language=en";
const INTERVAL_MS = 5 * 60 * 1000;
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
const itemName = i => String(i.name || i.displayName || i.title || i.devName || "Unnamed Fortnite item").slice(0, 120);

function toDiscovery(i) {
  const img = i.images || {};
  const image = [img.icon, img.featured, img.smallIcon, img.large, img.small, i.albumArt]
    .find(u => typeof u === "string" && u.startsWith("https://")) || null;
  return { id: itemId(i), name: itemName(i), image,
    category: String(i.type?.value || (i.albumArt ? "track" : "other")).toLowerCase(),
    foundAt: new Date().toISOString() };
}

let scanning = false;
async function scan() {
  if (scanning) return;
  scanning = true;
  status.state = "Checking";
  try {
    status.api = "Unreachable";
    const res = await fetch(API_URL, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(20000) });
    if (!res.ok) status.api = `Error ${res.status}`;
    if (!res.ok) throw new Error(`Fortnite API returned ${res.status}`);
    const items = flattenItems(await res.json());
    status.api = items.length ? "Connected" : "Unexpected response";
    if (!items.length) throw new Error("No items found; the source format may have changed.");
    const current = new Map(items.map(i => [itemId(i), i]));
    const previous = readBaseline();
    const oldIds = new Set(previous?.ids || []);
    const fresh = previous ? [...current].filter(([id]) => !oldIds.has(id)).map(([, i]) => toDiscovery(i)) : [];

    const recent = fresh.concat(status.recent).slice(0, 2000);
    const totalDiscovered = (status.totalDiscovered || 0) + fresh.length;
    // Write to a temporary file first so a restart cannot leave a half-written save.
    fs.writeFileSync(DATA_FILE + ".tmp", JSON.stringify({
      ids: [...new Set([...oldIds, ...current.keys()])], recent, totalDiscovered, savedAt: new Date().toISOString()
    }));
    fs.renameSync(DATA_FILE + ".tmp", DATA_FILE);
    Object.assign(status, { recent, totalDiscovered });
    status.newCount = fresh.length;
    status.totalTracked = current.size;
    status.feed = [...current.values()].map(i => ({ ...toDiscovery(i), foundAt: null, added: i.added || null }));
    status.lastResult = !previous ? `Baseline created with ${current.size} items. No alerts on the first run.`
      : fresh.length ? `${fresh.length} new item(s) found in the public feed.`
      : "No new items in the public feed.";
    status.lastSuccess = status.lastCheck = new Date().toISOString();
    status.state = "Online";
  } catch (e) {
    status.state = "Error";
    status.lastCheck = new Date().toISOString();
    status.lastResult = `Scan failed: ${e.message}`;
    console.error(status.lastResult);
  } finally { scanning = false; }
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

const FILES = {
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
  scan();
  setInterval(scan, INTERVAL_MS);
  scanExtra();
  setInterval(scanExtra, INTERVAL_MS);
});
