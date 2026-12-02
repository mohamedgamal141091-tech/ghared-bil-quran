// غرد بالقرآن — عامل الخدمة: يحفظ واجهة التطبيق للعمل دون إنترنت، ويقدّم الصوتيات المنزّلة
const APP='ghared-app-v4', AUDIO='ghared-audio', FONTS='ghared-fonts';
const SHELL=['./','./index.html','./tajweed.js','./tajweed-worker.js','./manifest.webmanifest','./icon-192.png','./icon-512.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(APP).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith('ghared-app-')&&k!==APP).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
async function audioResp(req){
  const c=await caches.open(AUDIO);const hit=await c.match(req.url);
  if(!hit)return fetch(req);
  const range=req.headers.get('range');
  if(!range||hit.type==='opaque')return hit;
  const blob=await hit.blob();const m=/bytes=(\d*)-(\d*)/.exec(range)||[];
  const size=blob.size,start=m[1]?+m[1]:0,end=m[2]?Math.min(+m[2],size-1):size-1;
  return new Response(blob.slice(start,end+1),{status:206,headers:{'Content-Type':hit.headers.get('Content-Type')||'audio/mpeg','Content-Range':`bytes ${start}-${end}/${size}`,'Content-Length':String(end-start+1),'Accept-Ranges':'bytes'}});
}
self.addEventListener('fetch',e=>{
  const req=e.request;if(req.method!=='GET')return;
  const u=new URL(req.url);
  if(u.hostname==='cdn.islamic.network'||u.hostname==='everyayah.com'){e.respondWith(audioResp(req));return}
  if(u.hostname==='fonts.googleapis.com'||u.hostname==='fonts.gstatic.com'){
    e.respondWith(caches.open(FONTS).then(async c=>{const hit=await c.match(req);const net=fetch(req).then(r=>{if(r.ok||r.type==='opaque')c.put(req,r.clone());return r}).catch(()=>hit);return hit||net}));return}
  if(u.origin!==location.origin)return;
  if(/\/(tj|ort|tajweed)\//.test(u.pathname)){ // ملفات محرك التجويد: تُحفظ عند أول استخدام لتعمل دون إنترنت
    e.respondWith(caches.open('ghared-tajweed').then(async c=>{const hit=await c.match(req);if(hit)return hit;const r=await fetch(req);if(r.ok)c.put(req,r.clone());return r}));return}
  if(req.mode==='navigate'){e.respondWith(fetch(req).then(r=>{if(r.ok){const cp=r.clone();caches.open(APP).then(c=>c.put('./index.html',cp))}return r}).catch(()=>caches.match('./index.html')));return}
  e.respondWith(caches.match(req).then(h=>h||fetch(req)));
});
