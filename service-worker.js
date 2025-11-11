const CACHE='laser-timer-pwz-bullseye-v2b';
const ASSETS=[
  './','./index.html','./style.css','./main.js','./manifest.json',
  './assets/audio/countdown_beep.wav','./assets/audio/steel_hit.wav',
  './assets/aruco/10.png','./assets/aruco/11.png','./assets/aruco/12.png','./assets/aruco/13.png','./assets/aruco/100.png',
  './assets/targets/bullseye_100.jpeg',
  'https://docs.opencv.org/4.x/opencv.js'
];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS)))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k!==CACHE).map(k=>caches.delete(k)))))});
self.addEventListener('fetch',e=>{e.respondWith(caches.match(e.request).then(r=>r||fetch(e.request).catch(()=>caches.match('./index.html'))))});
