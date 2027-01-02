// Descifra en el navegador lo que se pide. En el servidor solo hay archivos cifrados.
const BASE = new URL('./', self.location).pathname;
const PROPIOS = /^(acceso\.json|sw\.js|m|d\/[0-9a-f]+)$/;
let ses = null; const vistos = new Map(); // {k, hasta, man}

const bd = () => new Promise((ok, no) => { const r = indexedDB.open('privado', 1); r.onupgradeneeded = () => r.result.createObjectStore('k'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const op = async (modo, f) => { const d = await bd(); return new Promise((ok, no) => { const r = f(d.transaction('k', modo).objectStore('k')); r.onsuccess = () => { ok(r.result); d.close(); }; r.onerror = () => no(r.error); }); };
const SINRED = ['index.html', 'mediciones.html', 'mediciones.js', 'cable.js', 'planificacion.html', 'planes.js', 'guia.js', 'nube.js']; // se abren también sin conexión, desde una copia cifrada
const cierra = async () => { ses = null; vistos.clear(); await caches.delete('sinred'); await op('readwrite', s => s.delete('k')); };

async function trae(u, cache, quedan = 2) { // si falla la conexión, lo intenta otras dos veces
  try { const r = await fetch(BASE + u, { cache }); if (!r.ok) throw Error(u + ' ' + r.status); return new Uint8Array(await r.arrayBuffer()); }
  catch (e) { if (!quedan) throw e; await new Promise(ok => setTimeout(ok, 500)); return trae(u, cache, quedan - 1); }
}
async function conCopia(u, cache) {
  const c = await caches.open('sinred');
  try { const b = await trae(u, cache, navigator.onLine ? 2 : 0); await c.put(BASE + u, new Response(b)); return b; }
  catch (e) { const r = await c.match(BASE + u); if (!r) throw e; return new Uint8Array(await r.arrayBuffer()); }
}
const abre = (k, b, id) => crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12), additionalData: new TextEncoder().encode(id) }, k, b.slice(12));

async function sesion(nueva) {
  if (!nueva && ses && ses.hasta > Date.now()) return ses;
  const g = await op('readonly', s => s.get('k'));
  if (!g || g.hasta < Date.now()) { if (g) await cierra(); ses = null; vistos.clear(); return null; }
  const b = await conCopia('m', 'no-cache');
  try { return ses = { ...g, man: JSON.parse(new TextDecoder().decode(await abre(g.k, b, 'm'))) }; }
  catch { await cierra(); return null; } // la clave ha cambiado: hay que volver a entrar
}
async function archivo(s, id, copia) {
  if (!vistos.has(id)) { vistos.set(id, (copia ? conCopia : trae)('d/' + id, 'default').then(b => abre(s.k, b, id))); if (vistos.size > 8) vistos.delete(vistos.keys().next().value); }
  try { return await vistos.get(id); } catch (e) { vistos.delete(id); throw e; }
}
async function sirve(req, ruta) {
  const nav = req.mode === 'navigate';
  if (ruta === 'salir') { await cierra(); return Response.redirect(BASE, 302); }
  const s = await sesion(nav);
  if (!s) return nav ? fetch(BASE, { cache: 'no-cache' }) : new Response('', { status: 403 });
  const f = s.man[ruta || 'index.html'];
  if (!f) return nav ? Response.redirect(BASE, 302) : new Response('', { status: 404 });
  const h = { 'Content-Type': f.t, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };
  if (req.method === 'HEAD') return new Response(null, { headers: { ...h, 'Content-Length': f.n } });
  const b = await archivo(s, f.d, SINRED.includes(ruta || 'index.html')), r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get('range') || '');
  if (!r || (!r[1] && !r[2])) return new Response(b, { headers: { ...h, 'Content-Length': b.byteLength } });
  const n = b.byteLength, a = r[1] ? +r[1] : Math.max(0, n - r[2]), z = r[1] && r[2] ? Math.min(+r[2], n - 1) : n - 1;
  if (a > z) return new Response('', { status: 416, headers: { 'Content-Range': `bytes */${n}` } });
  return new Response(b.slice(a, z + 1), { status: 206, headers: { ...h, 'Content-Length': z - a + 1, 'Content-Range': `bytes ${a}-${z}/${n}` } });
}
addEventListener('install', () => skipWaiting());
addEventListener('activate', e => e.waitUntil(clients.claim()));
addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin || !u.pathname.startsWith(BASE) || !/^(GET|HEAD)$/.test(e.request.method)) return;
  const ruta = decodeURIComponent(u.pathname.slice(BASE.length)); if (PROPIOS.test(ruta)) return;
  e.respondWith(sirve(e.request, ruta));
});
