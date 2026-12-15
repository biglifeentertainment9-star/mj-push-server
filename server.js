// M J STREAMS push server: delivers Web Push notifications.
// Environment variables on the host (Render):
//   ADMIN_KEY          a long secret you invent; type the same one in Admin > Settings > Push Server
//   VAPID_PRIVATE_KEY  the private key shown after you tap GENERATE KEYS in the admin panel
//   VAPID_PUBLIC_KEY   (optional) the website sends its public key with every request
//   VAPID_SUBJECT      (optional) mailto:you@example.com
const http = require('http');
const crypto = require('crypto');
const webpush = require('web-push');

const PORT = process.env.PORT || 3000;
const ADMIN_KEY = process.env.ADMIN_KEY || '';
const PRIVATE = (process.env.VAPID_PRIVATE_KEY || '').trim();
const SUBJECT = process.env.VAPID_SUBJECT || 'mailto:info.mjstreams@gmail.com';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Admin-Key'
};
const send = (res, code, obj) => {
  res.writeHead(code, Object.assign({ 'Content-Type': 'application/json' }, CORS));
  res.end(JSON.stringify(obj));
};
const sameKey = (a, b) => {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
};
const clip = (v, n) => String(v == null ? '' : v).slice(0, n);
const isHttp = v => /^https?:\/\//i.test(String(v || ''));

http.createServer((req, res) => {
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
  if (req.method === 'GET' && (req.url === '/' || req.url.startsWith('/health'))) {
    return send(res, 200, { ok: true, push: !!(PRIVATE && ADMIN_KEY), connected: false });
  }
  if (req.method === 'POST' && req.url.startsWith('/push/send')) {
    if (!sameKey(req.headers['x-admin-key'], ADMIN_KEY)) return send(res, 401, { ok: false, error: 'Wrong admin key.' });
    let body = '';
    req.on('data', c => { body += c; if (body.length > 2e6) req.destroy(); });
    req.on('end', async () => {
      let j;
      try { j = JSON.parse(body); } catch (_) { return send(res, 400, { ok: false, error: 'Bad request.' }); }
      const pub = (process.env.VAPID_PUBLIC_KEY || j.pub || '').trim();
      if (!PRIVATE || !pub) return send(res, 500, { ok: false, error: 'The server has no VAPID keys yet.' });
      if (!Array.isArray(j.subs) || !j.payload) return send(res, 400, { ok: false, error: 'Nothing to send.' });
      try { webpush.setVapidDetails(SUBJECT, pub, PRIVATE); }
      catch (e) { return send(res, 500, { ok: false, error: 'The VAPID keys do not match. Generate keys again.' }); }
      const p = j.payload;
      const data = JSON.stringify({
        title: clip(p.title, 80), body: clip(p.body, 200), url: clip(p.url || '/', 400),
        image: isHttp(p.image) ? clip(p.image, 600) : undefined, tag: p.tag ? clip(p.tag, 40) : undefined
      });
      let sent = 0, failed = 0; const expired = [];
      const subs = j.subs.filter(s => s && isHttp(s.endpoint) && s.keys);
      for (let i = 0; i < subs.length; i += 25) {
        await Promise.all(subs.slice(i, i + 25).map(async s => {
          try { await webpush.sendNotification(s, data, { TTL: 86400, urgency: 'high' }); sent++; }
          catch (e) { if (e.statusCode === 404 || e.statusCode === 410) expired.push(s.endpoint); else failed++; }
        }));
      }
      send(res, 200, { ok: true, sent, failed, expired });
    });
    return;
  }
  send(res, 404, { ok: false, error: 'Not found.' });
}).listen(PORT, () => console.log('Push server listening on ' + PORT));
