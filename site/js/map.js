// The map: a puzzle's whole keyspace folded onto a square along a Hilbert curve.
// 256×256 sectors at the top level; each sector is itself a Hilbert-ordered 16×16 grid, and so on.
import { getGL, program, fitCanvas, clamp, lerp, ease } from './gl.js';
import { state, byN, CREW, d2xy, xy2d, hash32, rng, CREWS, handle, fmtInt, sup, open as openPuzzles } from './data.js';

const G = 256; // sectors per side
const MAXZ = 4096;

const VS = `attribute vec2 p; void main(){ gl_Position=vec4(p,0.,1.); }`;
const FS = `precision highp float;
uniform vec2 uRes; uniform vec2 uCenter; uniform float uPx; uniform float uTime; uniform sampler2D uState;
uniform float uMode; uniform vec4 uScan[24]; uniform float uScanN; uniform vec2 uHover; uniform vec4 uMine; uniform float uDpr;
float h(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
float n2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ float s=0.,a=.5; for(int i=0;i<4;i++){ s+=a*n2(p); p=p*2.07+vec2(3.1,1.7); a*=.5; } return s; }
// Hilbert index of a cell inside a 16x16 grid (float maths for GLSL ES 1.0)
float hil16(vec2 c){
  float x=c.x, y=c.y, d=0.;
  for(int k=0;k<4;k++){
    float s=pow(2.,3.-float(k));
    float rx=mod(floor(x/s),2.), ry=mod(floor(y/s),2.);
    d+=s*s*(rx<.5 ? ry : 3.-ry);
    x=mod(x,s); y=mod(y,s);
    if(ry<.5){ if(rx>.5){ x=s-1.-x; y=s-1.-y; } float t=x; x=y; y=t; }
  }
  return d;
}
float gridLine(vec2 w, float cells, float px){
  vec2 g=abs(fract(w*cells+.5)-.5)/ (cells/px);
  return 1.-smoothstep(0.,1.2*uDpr,min(g.x,g.y));
}
void main(){
  vec2 fc=gl_FragCoord.xy; fc.y=uRes.y-fc.y;
  vec2 w=uCenter+(fc-uRes*.5)/uPx;
  vec3 col;
  float inside=step(0.,w.x)*step(w.x,1.)*step(0.,w.y)*step(w.y,1.);
  // ocean beyond the map edge: engraved hatching
  vec3 ocean=vec3(.04,.02,.035);
  float hatch=smoothstep(.35,.0,abs(fract((fc.x+fc.y)/(7.*uDpr))-.5)*2.-.0)*.0;
  float hl=1.-smoothstep(.0,1.*uDpr,abs(fract((fc.x+fc.y)/(9.*uDpr))-.5)*9.*uDpr-1.);
  ocean+=vec3(.95,.85,.7)*hl*.035;
  // terrain (decorative): rolling fbm with level-of-detail blending
  float lz=log2(max(uPx/min(uRes.x,uRes.y),1.));
  float k0=floor(lz/2.)*2.; float fz=fract(lz/2.);
  float t1=fbm(w*5.*pow(2.,k0)), t2=fbm(w*5.*pow(2.,k0+2.));
  float hgt=mix(t1,t2,smoothstep(.2,1.,fz));
  float cont=abs(fract(hgt*9.)-.5);
  float contour=1.-smoothstep(.0,.035,cont);
  vec2 cell=floor(w*256.);
  vec4 st=texture2D(uState,(cell+.5)/256.);
  float fill=st.r, age=st.g, active=st.b;
  vec2 loc=fract(w*256.);
  float cellPx=uPx/256.;
  // partial fills follow the Hilbert path inside the sector
  float sub=hil16(floor(loc*16.))/256.;
  float filled = uMode<.5 ? step(sub+.0001, fill) : 0.;
  if(fill>.999) filled=1.;
  // land
  vec3 land=mix(vec3(.075,.035,.055),vec3(.13,.06,.085),hgt);
  float fog=fbm(w*3.+vec2(uTime*.02,uTime*.013));
  land=mix(land,vec3(.05,.025,.04),smoothstep(.35,.8,fog)*.6);
  land+=vec3(.95,.86,.7)*contour*.05;
  vec3 gold=mix(vec3(.66,.42,.14),vec3(1.,.8,.4),hgt*.8+.2);
  float fresh=1.-age;
  vec3 lit=gold*(.75+.35*fresh*(.6+.4*sin(uTime*3.+cell.x)))+vec3(1.,.95,.8)*contour*.12;
  // bevel on lit cells
  vec2 e=min(loc,1.-loc); float edge=min(e.x,e.y);
  lit*=.78+.22*smoothstep(0.,.18,edge);
  col=mix(land,lit,filled);
  // kangaroo mode: footprints instead of fills
  if(uMode>.5 && fill>0.){
    for(int i=0;i<3;i++){
      vec2 fp=vec2(h(cell+float(i)*7.1),h(cell+float(i)*3.3+11.))*.8+.1;
      float d=length((loc-fp)*cellPx);
      col+=vec3(1.,.8,.4)*smoothstep(2.5*uDpr+cellPx*.04,0.,d)*.9;
      col+=vec3(1.,.75,.3)*exp(-d*d/(40.*uDpr*uDpr+cellPx*cellPx*.01))*.15;
    }
  }
  // glow of searched area at low zoom
  col+=vec3(1.,.72,.3)*filled*fresh*.25;
  // active sectors
  if(active>.5){
    float pulse=.5+.5*sin(uTime*4.);
    col+=vec3(.55,.95,.9)*(1.-smoothstep(0.,.06,edge))*(.25+.35*pulse);
    col=mix(col,col+vec3(.2,.5,.48)*.18,1.-filled);
  }
  // graticule at several scales
  float g1=gridLine(w,16.,uPx)*.10;
  float g2=gridLine(w,256.,uPx)*smoothstep(4.,18.,uPx/256.)*.12;
  float g3=gridLine(w,4096.,uPx)*smoothstep(4.,18.,uPx/4096.)*.10;
  float g4=gridLine(w,65536.,uPx)*smoothstep(6.,24.,uPx/65536.)*.08;
  col+=vec3(.95,.88,.75)*(g1+g2+g3+g4);
  // hover
  if(uHover.x>=0. && cell==uHover){ col+=vec3(1.,.85,.5)*(1.-smoothstep(0.,max(.02,2.*uDpr/cellPx),edge))*.9; col+=vec3(.08,.05,.02); }
  // scanners
  for(int i=0;i<24;i++){
    if(float(i)>=uScanN) break;
    vec2 sp=uScan[i].xy;
    float d=length((w-sp)*uPx)/uDpr;
    float r=fract(uTime*.6+uScan[i].z);
    col+=vec3(.55,.98,.92)*(exp(-d*d/18.)*1.4+exp(-d/14.)*.25);
    col+=vec3(.55,.98,.92)*smoothstep(1.5,0.,abs(d-r*46.))*(1.-r)*.55;
  }
  if(uMine.w>.5){
    float d=length((w-uMine.xy)*uPx)/uDpr;
    float r=fract(uTime*.8);
    col+=vec3(1.,.95,.85)*(exp(-d*d/22.)*1.8+exp(-d/18.)*.3);
    col+=vec3(1.,.85,.5)*smoothstep(1.5,0.,abs(d-r*60.))*(1.-r)*.8;
  }
  col=mix(ocean,col,inside);
  // map border, double rule like an old chart
  vec2 bd=min(w,1.-w)*uPx;
  float b=min(bd.x,bd.y);
  float bo=max(-w.x,max(w.x-1.,max(-w.y,w.y-1.)))*uPx;
  col+=vec3(.95,.82,.55)*(smoothstep(1.5*uDpr,0.,abs(b))*.55*inside + smoothstep(1.2*uDpr,0.,abs(bo-7.*uDpr))*.35*(1.-inside));
  // vignette + grain
  vec2 v=fc/uRes-.5;
  col*=1.-.45*dot(v,v)*1.6;
  col+=(h(fc+fract(uTime)*91.)-.5)*.025;
  gl_FragColor=vec4(col,1.);
}`;

export function initMap({ reduced, onSelect }) {
  const frame = document.getElementById('map-frame');
  const cv = document.getElementById('map-gl');
  const ov = document.getElementById('map-overlay');
  const octx = ov.getContext('2d');
  const tip = document.getElementById('tip');
  const ret = document.getElementById('reticle');
  const retLbl = ret.querySelector('span');
  const sel = document.getElementById('map-puzzle');
  const lens = document.getElementById('lens');
  const lensKeys = document.getElementById('lens-keys');
  const lensRange = document.getElementById('lens-range');
  const hudSearched = document.getElementById('hud-searched');
  const hudZoom = document.getElementById('hud-zoom');
  const hudSpan = document.getElementById('hud-span');
  const title = document.getElementById('map-title');

  const gl = getGL(cv, { antialias: false });
  let prog, tex, quad;
  const stateBytes = new Uint8Array(G * G * 4);

  // ----- simulation of the crew on this map (demo) -----
  let N = 71, perm = null, searchedCount = 0, active = [], lastTick = performance.now();
  let mine = null;
  function permutation(seed) {
    const a = new Uint32Array(G * G);
    for (let i = 0; i < a.length; i++) a[i] = i;
    const r = rng(seed);
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); const t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }
  const rankOf = new Int32Array(G * G);
  function setPuzzle(n) {
    N = n;
    const p = byN(n);
    title.textContent = '#' + n;
    sel.value = String(n);
    perm = permutation(0x9e37 + n * 977);
    for (let i = 0; i < perm.length; i++) rankOf[perm[i]] = i;
    const frac = CREW.targets[n] || 0;
    searchedCount = Math.round(frac * G * G);
    stateBytes.fill(0);
    active = [];
    const nActive = frac > 0 ? 24 : 0;
    for (let i = 0; i < searchedCount; i++) {
      const d = perm[i];
      const [x, y] = d2xy(G, d);
      const o = (y * G + x) * 4;
      stateBytes[o] = 255;
      stateBytes[o + 1] = Math.min(255, 40 + Math.floor(((searchedCount - i) / searchedCount) * 215));
      stateBytes[o + 3] = Math.floor(hash32(d) * 8) * 32;
    }
    for (let i = 0; i < nActive; i++) {
      const d = perm[searchedCount + i];
      active.push({ d, fill: i < 2 ? 0.985 + i * 0.006 : hash32(d + 5) * 0.9, crew: Math.floor(hash32(d) * 8), w: Math.floor(hash32(d + 1) * 256), phase: hash32(d + 9) });
    }
    if (mine) mine = { d: pickUnsearched(), fill: 0 };
    syncActive();
    upload();
    hudSearched.textContent = frac > 0 ? (p.pub ? (frac * 100).toFixed(2) + '% of expected work' : ((searchedCount / (G * G)) * 100).toFixed(3) + '%') : 'not targeted yet';
    if (lensOn) closeLens();
  }
  function pickUnsearched() {
    for (let k = 0; k < 50; k++) {
      const d = Math.floor(Math.random() * G * G);
      if (rankOf[d] >= searchedCount + 24) return d;
    }
    return perm[perm.length - 1];
  }
  function syncActive() {
    for (const a of active) {
      const [x, y] = d2xy(G, a.d);
      const o = (y * G + x) * 4;
      stateBytes[o] = Math.floor(a.fill * 255);
      stateBytes[o + 1] = 0;
      stateBytes[o + 2] = 255;
      stateBytes[o + 3] = a.crew * 32;
    }
  }
  function upload() {
    if (!gl) { dirty2d = true; return; }
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, G, G, 0, gl.RGBA, gl.UNSIGNED_BYTE, stateBytes);
  }
  const SECTOR_SECONDS = 24 * (Math.pow(2, 70) / (G * G)) / CREW.keysPerSec; // ~2.5h for #71 at demo speed
  const completed = [];
  function simulate(now) {
    const dt = Math.min(0.5, (now - lastTick) / 1000);
    lastTick = now;
    if (!active.length) return;
    const rate = 1 / (SECTOR_SECONDS * Math.pow(2, (N - 71)));
    let changed = false;
    for (const a of active) {
      a.fill += dt * rate * (0.7 + a.phase * 0.6);
      if (a.fill >= 1) {
        const [x, y] = d2xy(G, a.d);
        const o = (y * G + x) * 4;
        stateBytes[o] = 255; stateBytes[o + 1] = 0; stateBytes[o + 2] = 0;
        completed.push({ d: a.d, t: now });
        searchedCount++;
        a.d = perm[searchedCount + 23];
        a.fill = 0;
        a.crew = Math.floor(hash32(a.d) * 8);
        a.w = Math.floor(hash32(a.d + 1) * 256);
        changed = true;
        document.dispatchEvent(new CustomEvent('ks:sector', { detail: { n: N, d: a.d } }));
      }
    }
    // age fresh cells
    for (let i = completed.length - 1; i >= 0; i--) {
      const c = completed[i];
      const k = (now - c.t) / 20000;
      const [x, y] = d2xy(G, c.d);
      stateBytes[(y * G + x) * 4 + 1] = Math.min(255, Math.floor(k * 255));
      if (k >= 1) completed.splice(i, 1);
      changed = true;
    }
    if (mine) { mine.fill = Math.min(1, mine.fill + dt * 0.0006); }
    syncActive();
    if (changed || (now | 0) % 3 === 0) upload();
  }
  function scannerPos(a) {
    const [sx, sy] = d2xy(G, a.d);
    const k = Math.min(255, Math.floor(a.fill * 256));
    const [ux, uy] = d2xy(16, k);
    const f = a.fill * 256 - k;
    const [vx, vy] = d2xy(16, Math.min(255, k + 1));
    return [(sx + (lerp(ux, vx, f) + 0.5) / 16) / G, (sy + (lerp(uy, vy, f) + 0.5) / 16) / G];
  }

  // ----- view -----
  const view = { cx: 0.5, cy: 0.5, z: 0.92, tx: 0.5, ty: 0.5, tz: 0.92 };
  const base = () => Math.min(cv.width, cv.height);
  const px = (z = view.z) => base() * z; // device pixels per world unit
  function toWorld(clientX, clientY, z = view.z, cx = view.cx, cy = view.cy) {
    const r = cv.getBoundingClientRect();
    const dpr = cv.width / r.width;
    const X = (clientX - r.left) * dpr, Y = (clientY - r.top) * dpr;
    return [cx + (X - cv.width / 2) / px(z), cy + (Y - cv.height / 2) / px(z)];
  }
  function toScreen(wx, wy) {
    return [(wx - view.cx) * px() + cv.width / 2, (wy - view.cy) * px() + cv.height / 2];
  }
  function zoomAt(clientX, clientY, factor) {
    const nz = clamp(view.tz * factor, 0.6, MAXZ);
    const [wx, wy] = toWorld(clientX, clientY, view.tz, view.tx, view.ty);
    const r = cv.getBoundingClientRect();
    const dpr = cv.width / r.width;
    const X = (clientX - r.left) * dpr, Y = (clientY - r.top) * dpr;
    view.tz = nz;
    view.tx = wx - (X - cv.width / 2) / (base() * nz);
    view.ty = wy - (Y - cv.height / 2) / (base() * nz);
    clampView();
  }
  function clampView() {
    view.tx = clamp(view.tx, -0.05, 1.05);
    view.ty = clamp(view.ty, -0.05, 1.05);
  }

  // ----- input -----
  const pointers = new Map();
  let drag = null, pinch = null, vel = [0, 0], hoverCell = null, lastPointer = null, interacted = false;
  cv.addEventListener('pointerdown', (e) => {
    cv.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    interacted = true;
    if (pointers.size === 1) drag = { x: e.clientX, y: e.clientY, tx: view.tx, ty: view.ty, t: performance.now(), moved: 0 };
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), z: view.tz, mx: (a[0] + b[0]) / 2, my: (a[1] + b[1]) / 2 };
      drag = null;
    }
  });
  cv.addEventListener('pointermove', (e) => {
    lastPointer = [e.clientX, e.clientY];
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, [e.clientX, e.clientY]);
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      const target = clamp(pinch.z * (d / pinch.d), 0.6, MAXZ);
      zoomAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, target / view.tz);
      return;
    }
    if (drag) {
      const r = cv.getBoundingClientRect();
      const dpr = cv.width / r.width;
      const dx = (e.clientX - drag.x) * dpr, dy = (e.clientY - drag.y) * dpr;
      drag.moved = Math.max(drag.moved, Math.abs(dx) + Math.abs(dy));
      const nx = drag.tx - dx / px(view.tz), ny = drag.ty - dy / px(view.tz);
      vel = [nx - view.tx, ny - view.ty];
      view.tx = nx; view.ty = ny; clampView();
      view.cx = view.tx; view.cy = view.ty;
    }
    updateHover(e.clientX, e.clientY, e.pointerType);
  });
  const end = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (drag && drag.moved < 6 && e.pointerType !== 'mouse') updateHover(e.clientX, e.clientY, 'touch', true);
    if (drag && pointers.size === 0) { view.tx += vel[0] * 6; view.ty += vel[1] * 6; clampView(); }
    if (pointers.size === 0) drag = null;
  };
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);
  cv.addEventListener('pointerleave', () => { frame.classList.remove('hovering'); if (!drag) hideTip(); });
  cv.addEventListener('pointerenter', () => frame.classList.add('hovering'));
  cv.addEventListener('wheel', (e) => {
    e.preventDefault();
    interacted = true;
    const f = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0018));
    zoomAt(e.clientX, e.clientY, f);
  }, { passive: false });
  cv.addEventListener('dblclick', (e) => zoomAt(e.clientX, e.clientY, 4));
  cv.addEventListener('keydown', (e) => {
    const step = 0.12 / view.tz;
    const r = cv.getBoundingClientRect();
    const k = e.key;
    if (k === 'ArrowLeft') view.tx -= step; else if (k === 'ArrowRight') view.tx += step;
    else if (k === 'ArrowUp') view.ty -= step; else if (k === 'ArrowDown') view.ty += step;
    else if (k === '+' || k === '=') zoomAt(r.left + r.width / 2, r.top + r.height / 2, 2);
    else if (k === '-' || k === '_') zoomAt(r.left + r.width / 2, r.top + r.height / 2, 0.5);
    else if (k === '0' || k === 'Home') home();
    else return;
    e.preventDefault();
    clampView();
    interacted = true;
  });
  const center = () => { const r = cv.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
  document.getElementById('zoom-in').onclick = () => { const c = center(); zoomAt(c[0], c[1], 3); };
  document.getElementById('zoom-out').onclick = () => { const c = center(); zoomAt(c[0], c[1], 1 / 3); };
  document.getElementById('zoom-home').onclick = home;
  function home() { view.tx = 0.5; view.ty = 0.5; view.tz = fitZ(); }
  const fitZ = () => (cv.width / cv.height < 0.8 ? 0.98 : 0.92);

  // ----- tooltip -----
  const keysPerSector = () => 1n << BigInt(N - 1 - 16);
  const start = () => 1n << BigInt(N - 1);
  const hex = (b) => '0x' + b.toString(16);
  const short = (b) => { const s = b.toString(16); return '0x' + (s.length > 14 ? s.slice(0, 7) + '…' + s.slice(-5) : s); };
  function ago(rank) {
    const secs = (searchedCount - rank) * (SECTOR_SECONDS / 24) * Math.pow(2, N - 71);
    if (secs < 3600) return Math.max(1, Math.round(secs / 60)) + ' min ago';
    if (secs < 86400 * 2) return Math.round(secs / 3600) + ' h ago';
    return Math.round(secs / 86400) + ' days ago';
  }
  function updateHover(clientX, clientY, type, tap) {
    const [wx, wy] = toWorld(clientX, clientY);
    const r = frame.getBoundingClientRect();
    ret.style.transform = `translate(${clientX - r.left}px,${clientY - r.top}px)`;
    if (wx < 0 || wy < 0 || wx >= 1 || wy >= 1) { hoverCell = null; hideTip(); retLbl.textContent = ''; return; }
    const cx = Math.floor(wx * G), cy = Math.floor(wy * G);
    hoverCell = [cx, cy];
    const d = xy2d(G, cx, cy);
    const key = keyAt(wx, wy);
    retLbl.textContent = short(key);
    if (type === 'touch' && !tap) return;
    const k0 = start() + BigInt(d) * keysPerSector();
    const k1 = k0 + keysPerSector() - 1n;
    const rank = rankOf[d];
    const p = byN(N);
    const act = active.find((a) => a.d === d);
    const isMine = mine && mine.d === d;
    let html = `<b>Sector ${d.toLocaleString('en-US')}</b><code>${short(k0)} → ${short(k1)}</code><br>2${sup(N - 17)} keys · `;
    if (isMine) html += `<span class="who">You are searching here, from your browser.</span>`;
    else if (act) html += `<span class="who">Being searched now by ${CREWS[act.crew]} · ${handle(act.w)} · ${Math.floor(act.fill * 100)}% done</span>`;
    else if (rank < searchedCount) {
      html += p.pub
        ? `<span class="who">Kangaroo footprints left by ${CREWS[Math.floor(hash32(d) * 8)]}</span><br>${ago(rank)}`
        : `<span class="who">Searched by ${CREWS[Math.floor(hash32(d) * 8)]} · ${handle(Math.floor(hash32(d + 1) * 256))}</span><br>${ago(rank)} · 16/16 checkpoints verified`;
    } else {
      html += `<span class="no">Unsearched. ${p.pub ? 'No footprints yet.' : `Chance the treasure is in this sector: 1 in ${fmtInt(G * G - searchedCount)}.`}</span>`;
    }
    tip.innerHTML = html;
    tip.classList.add('on');
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let x = clientX - r.left + 22, y = clientY - r.top + 22;
    if (x + tw > r.width - 12) x = clientX - r.left - tw - 22;
    if (y + th > r.height - 12) y = clientY - r.top - th - 22;
    tip.style.left = Math.max(8, x) + 'px';
    tip.style.top = Math.max(8, y) + 'px';
  }
  function hideTip() { tip.classList.remove('on'); hoverCell = null; }

  // key at any point on the map: deep Hilbert index -> key
  function keyAt(wx, wy) {
    const order = Math.min(26, Math.floor((N - 1) / 2));
    const n = Math.pow(2, order);
    const X = clamp(Math.floor(wx * n), 0, n - 1), Y = clamp(Math.floor(wy * n), 0, n - 1);
    const d = xy2d(n, X, Y);
    return start() + (BigInt(d) << BigInt(N - 1 - 2 * order));
  }

  // ----- lens: down to single keys -----
  let lensOn = false, lensWorker = null, lensAt = null, lensBuf = [];
  function openLens(key) {
    lensOn = true;
    lens.classList.add('on');
    lensAt = key;
    lensRange.textContent = 'Starting at ' + hex(key);
    lensKeys.innerHTML = '';
    lensBuf = [];
    try {
      if (!lensWorker) {
        lensWorker = new Worker('js/search-worker.js');
        lensWorker.onmessage = (e) => { if (e.data.type === 'progress') lensBuf.push(...e.data.samples.slice(-4)); };
      }
      lensWorker.postMessage({ type: 'stop' });
      lensWorker.postMessage({ type: 'start', from: hex(key), to: hex(key + 4000000n), address: byN(N).addr });
    } catch (e) { lensRange.textContent += ' (key stream unavailable here)'; }
  }
  function closeLens() {
    lensOn = false;
    lens.classList.remove('on');
    if (lensWorker) lensWorker.postMessage({ type: 'stop' });
  }
  document.getElementById('lens-close').onclick = () => { closeLens(); view.tz = Math.min(view.tz, 400); };
  let lensTick = 0;
  function pumpLens(now) {
    if (!lensOn || now - lensTick < 120 || !lensBuf.length) return;
    lensTick = now;
    const [k, addr] = lensBuf.shift();
    const li = document.createElement('li');
    li.innerHTML = `<span>0x${k}</span><span>${addr.slice(0, 10)}…</span>`;
    lensKeys.prepend(li);
    while (lensKeys.children.length > 22) lensKeys.lastChild.remove();
  }

  // ----- overlay (trail, labels, cartouches) -----
  function drawOverlay(t) {
    fitCanvas(ov, 2);
    const w = ov.width, h = ov.height, dpr = w / ov.clientWidth;
    octx.clearRect(0, 0, w, h);
    const P = px();
    // pick the finest Hilbert level whose cells are >= 18px
    let order = 0;
    for (let o = 2; o <= 20; o += 2) if (P / Math.pow(2, o) >= 18 * dpr) order = o;
    if (order >= 4) {
      const n = Math.pow(2, order);
      const x0 = Math.max(0, Math.floor((view.cx - w / 2 / P) * n)), x1 = Math.min(n - 1, Math.floor((view.cx + w / 2 / P) * n));
      const y0 = Math.max(0, Math.floor((view.cy - h / 2 / P) * n)), y1 = Math.min(n - 1, Math.floor((view.cy + h / 2 / P) * n));
      if ((x1 - x0 + 1) * (y1 - y0 + 1) < 9000) {
        const cs = P / n;
        octx.lineWidth = Math.max(1, Math.min(2.2, cs / 40)) * dpr;
        octx.strokeStyle = 'rgba(242,231,210,.22)';
        octx.beginPath();
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
          const d = xy2d(n, x, y);
          if (d + 1 >= n * n) continue;
          const [nx, ny] = d2xy(n, d + 1);
          const a = toScreen((x + 0.5) / n, (y + 0.5) / n), b = toScreen((nx + 0.5) / n, (ny + 0.5) / n);
          octx.moveTo(a[0], a[1]); octx.lineTo(b[0], b[1]);
        }
        octx.stroke();
        // key labels inside big cells
        if (cs > 120 * dpr) {
          octx.font = `${11 * dpr}px "JetBrains Mono", monospace`;
          octx.fillStyle = 'rgba(242,231,210,.5)';
          const step = BigInt(N - 1 - order * 1) >= 0n ? (1n << BigInt(Math.max(0, N - 1 - 2 * order))) : 1n;
          for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
            const d = xy2d(n, x, y);
            const k = start() + BigInt(d) * step;
            const s = toScreen(x / n, y / n);
            const txt = (cs > 260 * dpr ? hex(k) : short(k));
            octx.fillText(txt, s[0] + 8 * dpr, s[1] + 18 * dpr);
          }
        }
      }
    }
    // cartouches at the whole-map view
    const za = clamp(1 - (view.z - 1.2) / 1.5);
    if (za > 0.02) {
      octx.globalAlpha = za;
      octx.font = `italic ${Math.round(18 * dpr)}px "IM Fell English", Georgia, serif`;
      octx.fillStyle = 'rgba(242,231,210,.7)';
      octx.textAlign = 'center';
      const p = byN(N);
      const labels = p.pub
        ? [[0.3, 0.22, 'The Kangaroo Grounds'], [0.72, 0.62, 'Footprints of the crew'], [0.5, 0.9, `2${sup(N - 1)} keys, one public lock`]]
        : (CREW.targets[N] ? [[0.24, 0.18, 'Here be keys'], [0.74, 0.4, 'The Unsearched Deep'], [0.36, 0.78, 'Lantern Reach']] : [[0.5, 0.45, 'Uncharted'], [0.5, 0.55, 'The crew has not sailed here yet']]);
      for (const [x, y, s] of labels) { const q = toScreen(x, y); octx.fillText(s, q[0], q[1]); }
      octx.textAlign = 'left';
      // compass rose
      const q = toScreen(1, 1);
      drawCompass(octx, Math.min(q[0] - 60 * dpr, w - 70 * dpr), Math.min(q[1] - 60 * dpr, h - 90 * dpr), 34 * dpr, t, dpr);
      octx.globalAlpha = 1;
    }
    // scanner tags
    if (view.z > 6) {
      octx.font = `${12 * dpr}px Manrope, sans-serif`;
      for (const a of active) {
        const [x, y] = scannerPos(a);
        const s = toScreen(x, y);
        if (s[0] < 0 || s[1] < 0 || s[0] > w || s[1] > h) continue;
        octx.fillStyle = 'rgba(140,242,228,.9)';
        octx.fillText(handle(a.w), s[0] + 12 * dpr, s[1] - 10 * dpr);
      }
    }
    if (mine) {
      const s = toScreen(...scannerPos(mine));
      octx.font = `600 ${13 * dpr}px Manrope, sans-serif`;
      octx.fillStyle = '#fff3d6';
      octx.fillText('you', s[0] + 14 * dpr, s[1] - 12 * dpr);
    }
  }
  function drawCompass(c, x, y, r, t, dpr) {
    c.save();
    c.translate(x, y);
    c.strokeStyle = 'rgba(243,197,94,.7)';
    c.fillStyle = 'rgba(243,197,94,.75)';
    c.lineWidth = dpr;
    c.beginPath(); c.arc(0, 0, r, 0, Math.PI * 2); c.stroke();
    c.beginPath(); c.arc(0, 0, r * 0.78, 0, Math.PI * 2); c.stroke();
    for (let i = 0; i < 4; i++) {
      c.rotate(Math.PI / 2);
      c.beginPath(); c.moveTo(0, -r * 1.25); c.lineTo(r * 0.16, 0); c.lineTo(-r * 0.16, 0); c.closePath();
      i === 3 ? c.fill() : c.stroke();
    }
    c.rotate(Math.PI / 4);
    for (let i = 0; i < 4; i++) { c.rotate(Math.PI / 2); c.beginPath(); c.moveTo(0, -r * 0.8); c.lineTo(r * 0.09, 0); c.lineTo(-r * 0.09, 0); c.closePath(); c.stroke(); }
    c.restore();
  }

  // ----- 2D fallback renderer -----
  let dirty2d = true, img = null;
  function draw2D() {
    fitCanvas(cv, 2);
    const c = cv.getContext('2d');
    if (!img || dirty2d) {
      img = document.createElement('canvas'); img.width = G; img.height = G;
      const ic = img.getContext('2d');
      const id = ic.createImageData(G, G);
      for (let i = 0; i < G * G; i++) {
        const r = stateBytes[i * 4], b = stateBytes[i * 4 + 2];
        const lit = r / 255;
        id.data[i * 4] = 24 + lit * 220 + (b ? 60 : 0);
        id.data[i * 4 + 1] = 12 + lit * 165 + (b ? 120 : 0);
        id.data[i * 4 + 2] = 20 + lit * 60 + (b ? 110 : 0);
        id.data[i * 4 + 3] = 255;
      }
      ic.putImageData(id, 0, 0);
      dirty2d = false;
    }
    c.fillStyle = '#0a0509';
    c.fillRect(0, 0, cv.width, cv.height);
    c.imageSmoothingEnabled = false;
    const P = px();
    const o = toScreen(0, 0);
    c.drawImage(img, o[0], o[1], P, P);
    c.strokeStyle = 'rgba(243,197,94,.6)';
    c.strokeRect(o[0], o[1], P, P);
  }

  // ----- main loop -----
  let visible = false;
  let scanU = new Float32Array(24 * 4);
  function render(now) {
    const t = now / 1000;
    if (!reduced) {
      const k = 0.16;
      view.cx += (view.tx - view.cx) * k; view.cy += (view.ty - view.cy) * k;
      view.z = Math.exp(lerp(Math.log(view.z), Math.log(view.tz), k));
    } else { view.cx = view.tx; view.cy = view.ty; view.z = view.tz; }
    if (!reduced) simulate(now);
    if (gl) {
      fitCanvas(cv, 1.5);
      gl.viewport(0, 0, cv.width, cv.height);
      gl.useProgram(prog.p);
      gl.bindBuffer(gl.ARRAY_BUFFER, quad);
      gl.enableVertexAttribArray(prog.a.p);
      gl.vertexAttribPointer(prog.a.p, 2, gl.FLOAT, false, 0, 0);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(prog.u.uState, 0);
      gl.uniform2f(prog.u.uRes, cv.width, cv.height);
      gl.uniform2f(prog.u.uCenter, view.cx, view.cy);
      gl.uniform1f(prog.u.uPx, px());
      gl.uniform1f(prog.u.uTime, reduced ? 2 : t);
      gl.uniform1f(prog.u.uDpr, cv.width / cv.clientWidth);
      gl.uniform1f(prog.u.uMode, byN(N).pub ? 1 : 0);
      scanU.fill(0);
      active.forEach((a, i) => { const [x, y] = scannerPos(a); scanU.set([x, y, a.phase, 0], i * 4); });
      gl.uniform4fv(prog.u.uScan, scanU);
      gl.uniform1f(prog.u.uScanN, byN(N).pub ? 0 : active.length);
      gl.uniform2f(prog.u.uHover, hoverCell ? hoverCell[0] : -1, hoverCell ? hoverCell[1] : -1);
      if (mine) { const [x, y] = scannerPos(mine); gl.uniform4f(prog.u.uMine, x, y, 0, 1); } else gl.uniform4f(prog.u.uMine, 0, 0, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    } else draw2D();
    drawOverlay(t);
    // HUD
    const span = Math.pow(2, N - 1) / (view.z * view.z);
    hudZoom.textContent = (view.z / fitZ() < 10 ? (view.z / fitZ()).toFixed(1) : fmtInt(view.z / fitZ())) + '×';
    hudSpan.textContent = view.z < 1.2 ? 'whole range' : `≈ 2${sup(Math.max(0, Math.round(Math.log2(span))))} keys in view`;
    // lens trigger: deep enough that one order-14 cell is huge
    if (view.z > 1500 && !lensOn) openLens(keyAt(view.cx, view.cy));
    else if (lensOn && view.z < 900) closeLens();
    else if (lensOn && lensAt) {
      const k = keyAt(view.cx, view.cy);
      const diff = k > lensAt ? k - lensAt : lensAt - k;
      if (diff > (1n << BigInt(Math.max(0, N - 30)))) openLens(k);
    }
    pumpLens(now);
  }
  function loop(now) {
    requestAnimationFrame(loop);
    if (!visible) { if (!reduced) simulate(now); return; }
    render(now);
  }

  // ----- boot -----
  if (gl) {
    try {
      prog = program(gl, VS, FS);
      quad = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, quad);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    } catch (e) { console.warn('map shader failed, using 2D', e); }
  }
  function fillSelect() {
    sel.innerHTML = openPuzzles().map((p) => `<option value="${p.n}">Puzzle #${p.n}${p.pub ? ' · key public' : ''}${CREW.targets[p.n] ? ' · crew active' : ''}</option>`).join('');
    sel.value = String(N);
  }
  sel.addEventListener('change', () => { setPuzzle(Number(sel.value)); home(); onSelect && onSelect(N); });
  fillSelect();
  fitCanvas(cv, 1.5);
  view.z = view.tz = fitZ();
  setPuzzle(71);
  new IntersectionObserver((es) => { visible = es[0].isIntersecting; if (visible && reduced) render(performance.now()); }, { rootMargin: '80px' }).observe(frame);
  if (reduced) {
    // static map; still interactive, renders on input
    const rr = () => requestAnimationFrame(() => render(performance.now()));
    ['pointermove', 'wheel', 'keydown', 'pointerup'].forEach((ev) => cv.addEventListener(ev, rr));
    ['zoom-in', 'zoom-out', 'zoom-home'].forEach((id) => document.getElementById(id).addEventListener('click', rr));
    window.addEventListener('resize', rr);
    sel.addEventListener('change', rr);
    // keep lens pumping
    setInterval(() => { if (lensOn) pumpLens(performance.now()); }, 150);
  } else requestAnimationFrame(loop);

  return {
    show(n) { if (byN(n) && !byN(n).solved) { setPuzzle(n); home(); } },
    setMine(on) { mine = on ? { d: pickUnsearched(), fill: 0 } : null; if (on && N !== 71) { setPuzzle(71); home(); } },
    focusMine() { if (!mine) return; const [x, y] = scannerPos(mine); view.tx = x; view.ty = y; view.tz = 180; },
    refresh() { fillSelect(); },
    get puzzle() { return N; },
  };
}
