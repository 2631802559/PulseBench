'use strict';
const version='pulsebench-v3.1.2';
const shell=['./','index.html','motorcycles.html','style.css','mark.svg','app.webmanifest','icon-192.png','icon-512.png',
  'engine.js','drive.js','ui.js','garage.js','inputs.js','clips.js','recorder.js','extras.js','languages.js'];
self.addEventListener('install',event=>{
  event.waitUntil(caches.open(version).then(c=>c.addAll(shell)).then(()=>self.skipWaiting()));
});
self.addEventListener('activate',event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('pulsebench-v')&&k!==version)
    .map(k=>caches.delete(k)))).then(()=>self.clients.claim()));
});
const pages=new Set(shell.map(key=>new URL(key,self.registration.scope).pathname));
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url);
  if(event.request.method!=='GET'||url.origin!==location.origin||!pages.has(url.pathname))return;
  event.respondWith((async()=>{
    const cache=await caches.open(version);
    try{
      const response=await fetch(event.request);
      if(response.ok)await cache.put(url.pathname,response.clone());
      return response;
    }catch{
      return (await cache.match(url.pathname))||Response.error();
    }
  })());
});
