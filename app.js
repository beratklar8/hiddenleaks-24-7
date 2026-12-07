const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const PORT = Number(process.env.PORT || 3000);
const WEBHOOK = process.env.DISCORD_WEBHOOK_URL || "";
const API_URL = process.env.FORTNITE_API_URL ||
  "https://fortnite-api.com/v2/cosmetics/new?language=en";
const INTERVAL_MS = 5 * 60 * 1000;
const os = require("node:os");

const DATA_DIR = process.env.DATA_DIR ||
  path.join(os.tmpdir(), "hiddenleaks-data");

fs.mkdirSync(DATA_DIR, { recursive: true });

const DATA_FILE = path.join(DATA_DIR, "baseline.json");

let status = {
  state: "Starting",
  lastCheck: null,
  lastResult: "Waiting for first scan",
  newCount: 0,
  totalTracked: 0,
  source: API_URL,
  recent: []
};

function readBaseline() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, "utf8")); }
  catch { return null; }
}
function writeBaseline(ids) {
  fs.writeFileSync(DATA_FILE, JSON.stringify({ ids: [...ids], savedAt: new Date().toISOString() }, null, 2));
}
function flattenItems(payload) {
  const d = payload && payload.data;
  let candidates = [];
  if (Array.isArray(d)) candidates = d;
  else if (d && Array.isArray(d.items)) candidates = d.items;
  else if (d && d.items && typeof d.items === "object") {
    for (const value of Object.values(d.items)) {
      if (Array.isArray(value)) candidates.push(...value);
      else if (value && Array.isArray(value.items)) candidates.push(...value.items);
    }
  } else if (d && Array.isArray(d.br)) candidates = d.br;
  return candidates.filter(x => x && typeof x === "object");
}
function itemId(item) {
  return String(item.id || item.devName || item.name || item.displayName || JSON.stringify(item));
}
function itemName(item) {
  return String(item.name || item.displayName || item.devName || "Unnamed Fortnite item").slice(0, 120);
}
async function sendDiscord(item) {
  if (!WEBHOOK) return;
  const body = {
    content: `🚨 **FOUND LEAK!**\n**${itemName(item)}**\nBron: openbare Fortnite cosmetics-feed\nHIDDENLEAKS — automatische detectie`
  };
  const response = await fetch(WEBHOOK, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!response.ok) throw new Error(`Discord webhook returned ${response.status}`);
}
async function scan() {
  status.state = "Checking";
  try {
    const response = await fetch(API_URL, { headers: { "accept": "application/json" } });
    if (!response.ok) throw new Error(`Fortnite API returned ${response.status}`);
    const payload = await response.json();
    const items = flattenItems(payload);
    if (!items.length) throw new Error("No items found in the API response format; source may have changed.");

    const current = new Map(items.map(item => [itemId(item), item]));
    const previous = readBaseline();

    if (!previous) {
      writeBaseline(current.keys());
      status.lastResult = `Baseline created: ${current.size} items saved. No alerts on first run.`;
      status.newCount = 0;
      status.recent = [];
    } else {
      const oldIds = new Set(previous.ids || []);
      const fresh = [...current.entries()]
        .filter(([id]) => !oldIds.has(id))
        .map(([, item]) => item);

      // Merge IDs so previously seen items do not alert again.
      const merged = new Set([...oldIds, ...current.keys()]);
      writeBaseline(merged);

      status.newCount = fresh.length;
      status.recent = fresh.slice(0, 20).map(item => ({
        name: itemName(item),
        id: itemId(item),
        foundAt: new Date().toISOString()
      })).concat(status.recent).slice(0, 40);

      if (fresh.length) {
        status.lastResult = `FOUND LEAK! ${fresh.length} new item(s) in the monitored public feed.`;
        for (const item of fresh.slice(0, 10)) {
          try { await sendDiscord(item); }
          catch (err) { console.error("Discord notification failed:", err.message); }
        }
      } else {
        status.lastResult = "NO LEAKS FOUND — no new items in this monitored feed.";
      }
    }
    status.totalTracked = current.size;
    status.lastCheck = new Date().toISOString();
    status.state = "Online";
  } catch (err) {
    status.state = "Error";
    status.lastCheck = new Date().toISOString();
    status.lastResult = `Scan failed: ${err.message}`;
    console.error(status.lastResult);
  }
}

const page = `<!doctype html>
<html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>HIDDENLEAKS | 24/7 DataMiner</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#090d16;color:#f4f6fb;font:16px system-ui,Arial}
main{max-width:900px;margin:40px auto;padding:20px}.tag{color:#ff4568;font-weight:800;letter-spacing:3px}
h1{font-size:clamp(30px,7vw,54px);margin:8px 0}.muted{color:#9ba8bd}.panel{background:#121a2a;border:1px solid #27334a;border-radius:16px;padding:20px;margin:16px 0}
.status{font-weight:800;color:#8ee6b2}.error{color:#ff7e8d}.big{font-size:22px;font-weight:800}.item{padding:12px 0;border-top:1px solid #27334a}
small{color:#9ba8bd}a{color:#9fc4ff}
</style></head><body><main>
<div class="tag">HIDDENLEAKS</div><h1>24/7 DATAMINER</h1>
<p class="muted">Automatische controle van een openbare Fortnite cosmetics-feed. Laat deze server online draaien.</p>
<section class="panel"><div id="state" class="status">Connecting…</div><p id="result" class="big">Waiting for scan…</p>
<p>Laatste controle: <span id="last">—</span></p><p>Items in laatste scan: <span id="total">—</span></p>
<p>Volgende controle: ongeveer elke 5 minuten.</p></section>
<section class="panel"><h2>Recent gevonden</h2><div id="recent" class="muted">Nog geen nieuwe items.</div></section>
<section class="panel"><small>Bron: <span id="source"></span><br>Let op: dit controleert alleen deze openbare feed, niet alle Fortnite-bestanden of privé-/versleutelde leaks.</small></section>
<script>
async function refresh(){try{const r=await fetch('/status');const s=await r.json();
const state=document.getElementById('state');state.textContent=s.state;state.className=s.state==='Error'?'error':'status';
document.getElementById('result').textContent=s.lastResult;
document.getElementById('last').textContent=s.lastCheck?new Date(s.lastCheck).toLocaleString():'—';
document.getElementById('total').textContent=s.totalTracked||'—';
document.getElementById('source').textContent=s.source;
document.getElementById('recent').innerHTML=s.recent.length?s.recent.map(x=>'<div class="item"><b>'+escapeHtml(x.name)+'</b><br><small>'+new Date(x.foundAt).toLocaleString()+'</small></div>').join(''):'Nog geen nieuwe items.';
}catch(e){document.getElementById('state').textContent='Dashboard connection error';}}
function escapeHtml(v){return String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
refresh();setInterval(refresh,15000);
</script></main></body></html>`;

const server = http.createServer((req, res) => {
  if (req.url === "/status") {
    res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    return res.end(JSON.stringify(status));
  }
  if (req.url === "/" || req.url === "/index.html") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    return res.end(page);
  }
  res.writeHead(404); res.end("Not found");
});

server.listen(PORT, () => {
  console.log(`HIDDENLEAKS dashboard listening on port ${PORT}`);
  scan();
  setInterval(scan, INTERVAL_MS);
});
