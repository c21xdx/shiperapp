const http = require('http');
const https = require('https');
const os = require('os');

const PORT = process.env.PORT || 3000;
const HOST = '0.0.0.0';
const startedAt = Date.now();

let cache = { at: 0, info: null };

function fetchText(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: timeoutMs, headers: { 'User-Agent': 'node-egress-check/1.0' } }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) resolve(body.trim());
        else reject(new Error('HTTP ' + res.statusCode));
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

async function getEgress() {
  if (cache.info && Date.now() - cache.at < 60000) return cache.info;
  // Primary: ipinfo gives ip + geo + org in one call.
  try {
    const raw = await fetchText('https://ipinfo.io/json', 5000);
    const j = JSON.parse(raw);
    const info = { ip: j.ip || null, city: j.city || null, region: j.region || null, country: j.country || null, org: j.org || null, timezone: j.timezone || null, source: 'ipinfo.io' };
    if (info.ip) { cache = { at: Date.now(), info }; return info; }
  } catch (e) { /* fall through */ }
  // Fallback: plain IP only.
  for (const url of ['https://api.ipify.org', 'https://checkip.amazonaws.com', 'https://ifconfig.me/ip']) {
    try {
      const ip = await fetchText(url, 4000);
      if (/^\d+\.\d+\.\d+\.\d+$/.test(ip) || ip.includes(':')) {
        const info = { ip, city: null, region: null, country: null, org: null, timezone: null, source: url };
        cache = { at: Date.now(), info };
        return info;
      }
    } catch (e) { /* try next */ }
  }
  return cache.info || { ip: null, city: null, region: null, country: null, org: null, timezone: null, source: null };
}

function esc(s) {
  return String(s == null ? '-' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/ip') {
    const info = await getEgress();
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end((info.ip || 'unknown') + '\n');
    return;
  }
  const info = await getEgress();
  const now = new Date();
  const data = {
    egress_ip: info.ip,
    city: info.city,
    region: info.region,
    country: info.country,
    org: info.org,
    timezone: info.timezone,
    source: info.source,
    server_time_utc: now.toISOString(),
    server_time_shanghai: now.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }),
    hostname: os.hostname(),
    node: process.version,
    platform: os.platform() + ' ' + os.arch(),
    listen_port: PORT,
    uptime_seconds: Math.floor((Date.now() - startedAt) / 1000),
    client_ip: req.headers['x-forwarded-for'] || req.socket.remoteAddress,
    user_agent: req.headers['user-agent'] || null,
  };
  if (url.pathname === '/json' || url.searchParams.get('format') === 'json') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(data, null, 2) + '\n');
    return;
  }
  const rows = Object.entries(data).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('');
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>出口 IP</title><style>body{font-family:system-ui,sans-serif;max-width:640px;margin:40px auto;padding:0 16px}h1{font-size:28px}table{border-collapse:collapse;width:100%}td{border:1px solid #ccc;padding:8px}td:first-child{font-weight:700;width:180px}.ip{font-size:32px;font-weight:700}</style></head><body><h1>出口 IP</h1><p class="ip">${esc(info.ip || 'unknown')}</p><table>${rows}</table><p><a href="/ip">纯 IP</a> · <a href="/json">JSON</a></p></body></html>`);
});

server.listen(PORT, HOST, () => {
  console.log(`Listening on http://${HOST}:${PORT}`);
});
