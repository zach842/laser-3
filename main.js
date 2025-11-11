// Bullseye-only PWA v2b: non-blocking calibration + manual fallback + robust HSV thresholds
let cvReady=false, video, overlay, ctx, running=false, countdownEl;
let H=null, warpSize={w:900,h:1200}, detector=null, arucoDict=null;
let shotsFired=0,totalScore=0,gameShots=10,lastHitTs=0;
let soundOn=true;
let audioCtx=null;
let calibRunning=false;

const BULLSEYE={center:[450,600], rings:[120,220,320,420], points:[10,9,8,7,6]};

function onOpenCvReady(){
  cv['onRuntimeInitialized']=()=>{
    try{
      if (cv.aruco_Dictionary) {
        arucoDict=new cv.aruco_Dictionary(cv.aruco_DICT_4X4_50);
        detector=new cv.aruco_Detector(arucoDict,new cv.aruco_DetectorParameters());
      }
    }catch(e){ console.warn('Aruco not available', e); }
    cvReady=true; setTimeout(()=>document.getElementById('splash').style.display='none',200);
  };
}
function onOpenCvFail(){ document.getElementById('splash').querySelector('.tip').textContent='OpenCV failed to load. Reload?'; }

function $(q){return document.querySelector(q);}

function init(){
  video=$('#video'); overlay=$('#overlay'); ctx=overlay.getContext('2d'); countdownEl=$('#countdown');
  $('#settingsBtn').onclick=()=>$('#drawer').classList.add('open');
  $('#closeDrawer').onclick=()=>$('#drawer').classList.remove('open');
  $('#soundToggle').onchange=(e)=>{soundOn=e.target.checked;};
  $('#themeToggle').onchange=(e)=>document.body.classList.toggle('dark', e.target.checked);
  $('#resetScores').onclick=()=>{localStorage.removeItem('laser_scores'); alert('Scores reset');};
  $('#gameSelect').onchange=(e)=>gameShots=parseInt(e.target.value,10);
  $('#startBtn').onclick=startFlow;
  $('#calibBtn').onclick=()=>{ H=null; startCalibration(); };
  const prefs=JSON.parse(localStorage.getItem('laser_prefs')||'{}');
  if (prefs.dark){ $('#themeToggle').checked=true; document.body.classList.add('dark');}
  if ('sound' in prefs){ $('#soundToggle').checked=!!prefs.sound; soundOn=!!prefs.sound; }
}
window.addEventListener('DOMContentLoaded', init);
window.addEventListener('beforeunload', ()=>{
  localStorage.setItem('laser_prefs', JSON.stringify({dark:document.body.classList.contains('dark'), sound:soundOn}));
});

async function startFlow(){
  if (!cvReady){ alert('Vision engine loading…'); return; }
  if (running) return;
  try{ audioCtx = audioCtx || new (window.AudioContext||window.webkitAudioContext)(); }catch(e){}
  try{
    const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'},audio:false});
    video.srcObject=stream; await video.play();
    overlay.width=video.videoWidth; overlay.height=video.videoHeight;
  }catch(e){ alert('Camera permission failed.'); return; }
  if (!H){ await startCalibration(); if (!H){ return; } }
  await countdown(10);
  shotsFired=0; totalScore=0; updateStats();
  running=true; loop();
}

// -------- Calibration ----------
async function startCalibration(){
  if (calibRunning) return;
  const status=document.getElementById('status');
  if (!detector){ manualCalibrate(); return; } // fallback if aruco unavailable
  calibRunning=true;
  status.textContent='Show 10–13 markers…';
  const tEnd = performance.now()+8000; // up to 8s; yields to UI

  const tryFrame = () => new Promise((resolve)=>{
    requestAnimationFrame(()=>{
      ctx.drawImage(video,0,0,overlay.width,overlay.height);
      const src = cv.imread(overlay);
      const res = arucoDetectAndHomographyFast(src);
      src.delete();
      if (res && res.H){ H && H.delete(); H=res.H; resolve(true); }
      else resolve(false);
    });
  });

  while (performance.now()<tEnd){
    const ok = await tryFrame();
    if (ok){ status.textContent='Calibrated'; calibRunning=false; return; }
    await new Promise(r=>setTimeout(r,60));
  }
  calibRunning=false;
  if (!H){
    status.textContent='Tap Calibrate to retry (or do manual)';
    manualCalibratePrompt();
  }
}

function manualCalibratePrompt(){
  const go = confirm('Could not find ArUco markers.\nDo manual 4-corner calibration?');
  if (go) manualCalibrate();
}

function manualCalibrate(){
  // Click TL, TR, BR, BL in the live view
  const pts=[];
  const handler=(ev)=>{
    const rect = overlay.getBoundingClientRect();
    const x = (ev.clientX - rect.left) * (overlay.width/rect.width);
    const y = (ev.clientY - rect.top) * (overlay.height/rect.height);
    pts.push({x,y});
    drawCross(x,y);
    if (pts.length===4){
      overlay.removeEventListener('click', handler);
      const srcTri=cv.matFromArray(4,1,cv.CV_32FC2,[pts[0].x,pts[0].y, pts[1].x,pts[1].y, pts[2].x,pts[2].y, pts[3].x,pts[3].y]);
      const dstTri=cv.matFromArray(4,1,cv.CV_32FC2,[0,0, warpSize.w,0, warpSize.w,warpSize.h, 0,warpSize.h]);
      const HH=cv.getPerspectiveTransform(srcTri,dstTri);
      srcTri.delete(); dstTri.delete();
      H && H.delete(); H=HH;
      document.getElementById('status').textContent='Calibrated (manual)';
    }
  };
  alert('Manual calibration: click TL, TR, BR, BL corners on the paper.');
  overlay.addEventListener('click', handler);
}

function drawCross(x,y){
  ctx.save(); ctx.strokeStyle='#ff0'; ctx.lineWidth=2;
  ctx.beginPath(); ctx.moveTo(x-10,y); ctx.lineTo(x+10,y); ctx.moveTo(x,y-10); ctx.lineTo(x,y+10); ctx.stroke(); ctx.restore();
}

// Downscaled ArUco detection to prevent “freeze” on low power devices
function arucoDetectAndHomographyFast(src){
  if (!detector) return null;
  let small=new cv.Mat(); let scaleX = 1.0, scaleY = 1.0;
  if (src.cols>640){
    const dsize=new cv.Size(640, Math.round(src.rows * (640/src.cols)));
    cv.resize(src, small, dsize, 0,0, cv.INTER_AREA);
    scaleX = src.cols / small.cols; scaleY = src.rows / small.rows;
  } else {
    small = src.clone();
  }
  const gray=new cv.Mat(); cv.cvtColor(small, gray, cv.COLOR_RGBA2GRAY, 0);
  const corners=new cv.MatVector(); const ids=new cv.Mat();
  try{
    detector.detectMarkers(gray, corners, ids);
    if (ids.rows < 4){ return null; }
    let pts=[];
    for (let i=0;i<corners.size();i++){
      const m=corners.get(i);
      for (let k=0;k<4;k++){
        pts.push({x:m.data32F[k*2]*scaleX, y:m.data32F[k*2+1]*scaleY});
      }
      m.delete();
    }
    const sum=p=>p.x+p.y, dif=p=>p.x-p.y;
    const tl=pts.reduce((a,b)=>sum(a)<sum(b)?a:b);
    const br=pts.reduce((a,b)=>sum(a)>sum(b)?a:b);
    const tr=pts.reduce((a,b)=>dif(a)<dif(b)?a:b);
    const bl=pts.reduce((a,b)=>dif(a)>dif(b)?a:b);
    const srcTri=cv.matFromArray(4,1,cv.CV_32FC2,[tl.x,tl.y, tr.x,tr.y, br.x,br.y, bl.x,bl.y]);
    const dstTri=cv.matFromArray(4,1,cv.CV_32FC2,[0,0, warpSize.w,0, warpSize.w,warpSize.h, 0,warpSize.h]);
    const HH=cv.getPerspectiveTransform(srcTri, dstTri);
    srcTri.delete(); dstTri.delete();
    return {H:HH};
  } finally {
    gray.delete(); corners.delete(); ids.delete(); small.delete();
  }
}

// -------- Gameplay ----------
async function loop(){
  if (!running) return;
  ctx.drawImage(video,0,0,overlay.width,overlay.height);
  const src=cv.imread(overlay);
  if (!H){ document.getElementById('status').textContent='Lost calibration'; running=false; src.delete(); return; }
  const hit = detectRedHSV(src);
  if (hit){
    const sp=cv.matFromArray(1,1,cv.CV_32FC2,[hit.x,hit.y]);
    const dp=cv.perspectiveTransform(sp, H);
    const a=dp.data32F; const ptW={x:a[0], y:a[1]};
    sp.delete(); dp.delete();
    const now=performance.now();
    if (now - lastHitTs > 180){
      lastHitTs=now;
      const score=scoreBullseye(ptW);
      shotsFired++; totalScore+=score; updateStats(score);
      drawHit(hit, score); playSteel();
      if (shotsFired>=gameShots){ running=false; setTimeout(()=>alert(`Done! Total=${totalScore}  Avg=${(totalScore/gameShots).toFixed(1)}`), 60); }
    }
  }
  src.delete();
  if (running) requestAnimationFrame(loop);
}

function scoreBullseye(ptW){
  const [cx,cy]=BULLSEYE.center;
  const rings=BULLSEYE.rings, pts=BULLSEYE.points;
  const d=Math.hypot(ptW.x-cx, ptW.y-cy);
  for (let i=0;i<rings.length;i++){ if (d<=rings[i]) return pts[i]; }
  return pts[pts.length-1];
}

// Robust HSV thresholds + morphology
function detectRedHSV(src){
  const rgb=new cv.Mat(); const hsv=new cv.Mat();
  cv.cvtColor(src, rgb, cv.COLOR_RGBA2RGB, 0);
  cv.cvtColor(rgb, hsv, cv.COLOR_RGB2HSV, 0);
  const m1=new cv.Mat(), m2=new cv.Mat(), mask=new cv.Mat();
  cv.inRange(hsv, new cv.Mat(hsv.rows,hsv.cols,hsv.type(), [0,120,180,0]), new cv.Mat(hsv.rows,hsv.cols,hsv.type(), [10,255,255,0]), m1);
  cv.inRange(hsv, new cv.Mat(hsv.rows,hsv.cols,hsv.type(), [160,120,180,0]), new cv.Mat(hsv.rows,hsv.cols,hsv.type(), [179,255,255,0]), m2);
  cv.add(m1,m2,mask);
  const k=cv.Mat.ones(3,3,cv.CV_8U);
  cv.morphologyEx(mask, mask, cv.MORPH_OPEN, k);
  let contours=new cv.MatVector(); let hierarchy=new cv.Mat();
  cv.findContours(mask, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
  let best=null, bestArea=0;
  for (let i=0;i<contours.size();i++){
    const c=contours.get(i); const a=cv.contourArea(c);
    if (a>12 && a>bestArea){
      const m=cv.moments(c);
      if (m.m00!==0){ best={x:Math.round(m.m10/m.m00), y:Math.round(m.m01/m.m00)}; bestArea=a; }
    }
  }
  rgb.delete(); hsv.delete(); m1.delete(); m2.delete(); mask.delete(); k.delete(); contours.delete(); hierarchy.delete();
  return best;
}

// ------ UI helpers ------
function playBeep(){
  if (!soundOn || !audioCtx) return;
  const o=audioCtx.createOscillator(), g=audioCtx.createGain();
  o.type='sine'; o.frequency.value=880;
  g.gain.setValueAtTime(0, audioCtx.currentTime);
  g.gain.linearRampToValueAtTime(0.5, audioCtx.currentTime+0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime+0.18);
  o.connect(g).connect(audioCtx.destination); o.start(); o.stop(audioCtx.currentTime+0.2);
}
function playSteel(){
  if (!soundOn || !audioCtx) return;
  const o1=audioCtx.createOscillator(), o2=audioCtx.createOscillator(), g=audioCtx.createGain();
  o1.type='sine'; o2.type='sine'; o1.frequency.value=1200; o2.frequency.value=2200;
  const end=audioCtx.currentTime+0.22;
  g.gain.setValueAtTime(0.7, audioCtx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.0001, end);
  o1.connect(g); o2.connect(g); g.connect(audioCtx.destination);
  o1.start(); o2.start(); o1.stop(end); o2.stop(end);
}

function sTo(ms){return new Promise(r=>setTimeout(r,ms));}
async function countdown(n){
  countdownEl.classList.remove('hidden');
  for (let i=n;i>0;i--){ countdownEl.textContent=String(i); playBeep(); await sTo(1000); }
  countdownEl.textContent='GO!'; playBeep(); await sTo(600); countdownEl.classList.add('hidden');
}

function updateStats(last=null){
  document.getElementById('lastScore').textContent = last!==null? last : '—';
  document.getElementById('shotsFired').textContent = shotsFired;
  document.getElementById('totalScore').textContent = totalScore;
  document.getElementById('avgScore').textContent = shotsFired? (totalScore/shotsFired).toFixed(1) : 0;
}
