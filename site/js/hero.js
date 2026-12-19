// Hero: the 2015 puzzle transaction as a constellation of 256 outputs, scroll-driven dive into #71.
import { getGL, program, buffer, attrib, fitCanvas, m4, smooth, lerp, ease, clamp } from './gl.js';
import { state, byN, d2xy, fmtBtc } from './data.js';

const GA = Math.PI * (3 - Math.sqrt(5));
function starPos(n) {
  const r = 0.62 * Math.sqrt(n) + 0.35;
  const a = n * GA;
  return [Math.cos(a) * r, Math.sin(a) * r, Math.sin(n * 0.37) * 0.22 + (n > 160 ? -0.3 : 0)];
}

const BG_VS = `attribute vec2 p; varying vec2 v; void main(){ v=p*.5+.5; gl_Position=vec4(p,0.,1.); }`;
const BG_FS = `precision highp float; varying vec2 v; uniform vec2 uRes; uniform float uTime; uniform float uDive;
float h(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
float n2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ float s=0.,a=.5; for(int i=0;i<5;i++){ s+=a*n2(p); p=p*2.03+vec2(1.7,9.2); a*=.5; } return s; }
void main(){
  vec2 uv=v; vec2 q=(uv-.5)*vec2(uRes.x/uRes.y,1.);
  float r=length(q-vec2(.18,0.));
  vec3 c=mix(vec3(.11,.045,.08),vec3(.035,.016,.03),smoothstep(0.,1.1,r));
  float neb=fbm(q*2.2+vec2(uTime*.01,-uTime*.006));
  float neb2=fbm(q*4.+neb*1.6-uTime*.008);
  c+=vec3(.28,.07,.12)*pow(neb2,3.)*.9*(1.-smoothstep(.2,1.2,r));
  c+=vec3(.35,.24,.08)*pow(neb,5.)*.35;
  // star dust
  vec2 g=q*90.; vec2 id=floor(g); float s=h(id);
  float tw=.6+.4*sin(uTime*(1.+s*3.)+s*40.);
  float d=length(fract(g)-.5-(vec2(h(id+3.),h(id+7.))-.5)*.6);
  c+=vec3(1.,.93,.82)*smoothstep(.09,0.,d)*step(.985,s)*tw*.8;
  c*=1.-.55*smoothstep(.5,1.25,length(uv-.5)*1.4);
  c=mix(c,vec3(.04,.02,.03),uDive*.4);
  gl_FragColor=vec4(c,1.);
}`;

const LN_VS = `attribute vec3 pos; attribute vec4 col; attribute vec2 nt; uniform mat4 uMVP; uniform float uSweep; uniform float uTime;
varying vec4 vc; varying float vt; varying float vn;
void main(){ vc=col; vt=nt.y; vn=nt.x; gl_Position=uMVP*vec4(pos,1.); }`;
const LN_FS = `precision highp float; varying vec4 vc; varying float vt; varying float vn; uniform float uSweep; uniform float uTime;
void main(){
  float a=vc.a;
  if(vn>=0.){
    float vis=smoothstep(uSweep,uSweep-.04,vn);
    float head=exp(-pow((vn-uSweep)*30.,2.))*1.5;
    float pulse=exp(-pow((vt-fract(uTime*.22+vn*5.3))*9.,2.));
    a=a*(.25+.75*vt)*vis + head*vt*.5 + pulse*vis*.18;
  }
  gl_FragColor=vec4(vc.rgb*a,a);
}`;

const PT_VS = `attribute vec3 pos; attribute vec4 meta; uniform mat4 uMVP; uniform float uScale; uniform float uTime; uniform float uReveal; uniform float uFocus;
varying vec3 vCol; varying float vRing; varying float vAlpha; varying float vCore; varying float vSolved;
void main(){
  vec4 cp=uMVP*vec4(pos,1.); gl_Position=cp;
  float n=meta.x, st=meta.y, prize=meta.z;
  vec3 gold=vec3(1.,.78,.36), dim=vec3(.46,.38,.35), ghost=vec3(.36,.3,.3), vel=vec3(.95,.9,.82);
  float open=step(.5,st)*step(st,2.5);
  float pulse=.85+.15*sin(uTime*2.+n*1.7);
  float sz = st<.5 ? 7. : (st>2.5 ? 3. : (10.+prize*16.)*pulse);
  vec3 c = st<.5 ? dim : (st>2.5 ? ghost : gold);
  c=mix(vel*.7, c, uReveal);
  sz=mix(6.,sz,uReveal);
  float f=1.-step(.5,abs(n-uFocus));
  sz*=1.+f*.6; c=mix(c,vec3(1.,.92,.7),f*.5);
  vRing=step(1.5,st)*step(st,2.5)*uReveal;
  vAlpha = st>2.5 ? .55 : (st<.5 ? .75 : 1.);
  vCore=open;
  vSolved=(1.-step(.5,st))*uReveal;
  vCol=c;
  gl_PointSize=clamp(sz*uScale/cp.w, 1.5, 220.);
}`;
const PT_FS = `precision highp float; varying vec3 vCol; varying float vRing; varying float vAlpha; varying float vCore; varying float vSolved;
void main(){
  vec2 q=gl_PointCoord-.5;
  float d=length(q)*2.;
  if(d>1.) discard;
  if(vSolved>.5){
    float ang=atan(q.y,q.x);
    float crack=step(.35,abs(sin(ang*1.5+1.3)));
    float rr=smoothstep(.14,0.,abs(d-.55))*crack;
    float a=rr*.7;
    gl_FragColor=vec4(vec3(.62,.54,.5)*a,a);
    return;
  }
  float core=smoothstep(.32,.0,d);
  float halo=exp(-d*d*5.)*(.35+.4*vCore);
  float ring=vRing*smoothstep(.07,0.,abs(d-.78))*.9;
  vec3 c=vCol*(core*1.4+halo)+vec3(.55,.95,.9)*ring;
  float a=(core+halo+ring)*vAlpha;
  gl_FragColor=vec4(c*vAlpha,a);
}`;

export function initHero({ reduced }) {
  const cv = document.getElementById('hero-gl');
  const lc = document.getElementById('hero-labels');
  const ctx = lc.getContext('2d');
  const section = document.getElementById('hero');
  const beats = [...document.querySelectorAll('.beat')];
  const bar = document.querySelector('.hero-progress span');
  const gl = getGL(cv);

  const P = [];
  for (let n = 1; n <= 256; n++) P.push(starPos(n));
  const status = (n) => {
    if (n > 160) return 3;
    const p = byN(n);
    if (p.solved) return 0;
    return p.pub ? 2 : 1;
  };
  const prizeNorm = (n) => (n > 160 ? 0 : clamp(byN(n).sats / 16e8));

  let progress = 0, target = 0, t0 = performance.now(), mouse = [0, 0], mouseT = [0, 0];
  let mvp = null;

  // ----- GL setup -----
  let bg, ln, pt, bgBuf, lnBuf, lnCount, ptBuf, ptMeta, ctr;
  function build() {
    bg = program(gl, BG_VS, BG_FS);
    ln = program(gl, LN_VS, LN_FS);
    pt = program(gl, PT_VS, PT_FS);
    bgBuf = buffer(gl, new Float32Array([-1, -1, 3, -1, -1, 3]));
    // lines: pos3 col4 nt2
    const L = [];
    const push = (a, b, col, n, ta = 0, tb = 1) => { L.push(...a, ...col, n, ta, ...b, ...col, n, tb); };
    for (let r = 1; r <= 10; r++) {
      const seg = 160;
      const al = r % 5 === 0 ? 0.13 : 0.06;
      for (let i = 0; i < seg; i++) {
        const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
        const R = r * 0.92;
        push([Math.cos(a0) * R, Math.sin(a0) * R, 0], [Math.cos(a1) * R, Math.sin(a1) * R, 0], [0.95, 0.88, 0.75, al], -1);
      }
    }
    for (let i = 0; i < 32; i++) {
      const a = (i / 32) * Math.PI * 2;
      push([Math.cos(a) * 0.5, Math.sin(a) * 0.5, 0], [Math.cos(a) * 9.6, Math.sin(a) * 9.6, 0], [0.95, 0.88, 0.75, i % 4 === 0 ? 0.09 : 0.035], -1);
    }
    for (let n = 1; n <= 256; n++) {
      const st = status(n);
      const col = st === 0 ? [0.6, 0.5, 0.45, 0.16] : st === 3 ? [0.5, 0.42, 0.4, 0.07] : [1, 0.78, 0.38, 0.42];
      push([0, 0, 0], P[n - 1], col, (n - 1) / 255, 0, 1);
    }
    lnCount = L.length / 9;
    lnBuf = buffer(gl, new Float32Array(L));
    const pos = [], meta = [];
    for (let n = 1; n <= 256; n++) { pos.push(...P[n - 1]); meta.push(n, status(n), prizeNorm(n), 0); }
    ptBuf = buffer(gl, new Float32Array(pos));
    ptMeta = buffer(gl, new Float32Array(meta));
    ctr = { pos: buffer(gl, new Float32Array([0, 0, 0])), meta: buffer(gl, new Float32Array([0, 1, 1.6, 0])) };
  }

  function camera(p, t, w, h) {
    const aspect = w / h;
    const d = smooth(0.72, 0.985, p);
    const de = ease.inOut(d);
    const az = 0.6 + t * 0.025 + p * 1.5 * (1 - d * 0.6) + mouse[0] * 0.08;
    const el = lerp(1.08, 0.62, smooth(0, 0.65, p)) + mouse[1] * 0.05;
    const fit = aspect < 1 ? Math.pow(1 / aspect, 0.55) : 1;
    let dist = lerp(21, 15.5, smooth(0.05, 0.7, p)) * fit;
    const f = P[70];
    const tgt = [f[0] * de, f[1] * de, f[2] * de];
    dist = Math.exp(lerp(Math.log(dist), Math.log(0.35), ease.in(d)));
    const eye = [tgt[0] + Math.cos(az) * Math.cos(el) * dist, tgt[1] + Math.sin(az) * Math.cos(el) * dist, tgt[2] + Math.sin(el) * dist];
    const proj = m4.perspective(0.82, aspect, 0.05, 200);
    const view = m4.lookAt(eye, tgt, [0, 0, 1]);
    const shift = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, aspect > 1.15 ? 0.32 * (1 - de) : 0, aspect <= 1.15 ? 0.36 * (1 - de) : 0, 0, 1]);
    return { mvp: m4.mul(shift, m4.mul(proj, view)), dive: d };
  }

  function drawGL(p, t) {
    fitCanvas(cv, 1.75);
    const w = cv.width, h = cv.height;
    gl.viewport(0, 0, w, h);
    const cam = camera(p, t, w, h);
    mvp = cam.mvp;
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.useProgram(bg.p);
    attrib(gl, bg.a.p, bgBuf, 2);
    gl.uniform2f(bg.u.uRes, w, h);
    gl.uniform1f(bg.u.uTime, t);
    gl.uniform1f(bg.u.uDive, cam.dive);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disableVertexAttribArray(bg.a.p);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(ln.p);
    const S = 9 * 4;
    attrib(gl, ln.a.pos, lnBuf, 3, S, 0);
    attrib(gl, ln.a.col, lnBuf, 4, S, 12);
    attrib(gl, ln.a.nt, lnBuf, 2, S, 28);
    gl.uniformMatrix4fv(ln.u.uMVP, false, mvp);
    gl.uniform1f(ln.u.uSweep, reduced ? 1.05 : lerp(0.0, 1.06, smooth(0.16, 0.42, p)) + (p < 0.16 ? 1.06 * (1 - smooth(0.08, 0.16, p)) : 0));
    gl.uniform1f(ln.u.uTime, t);
    gl.drawArrays(gl.LINES, 0, lnCount);
    [ln.a.pos, ln.a.col, ln.a.nt].forEach((l) => l >= 0 && gl.disableVertexAttribArray(l));

    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(pt.p);
    attrib(gl, pt.a.pos, ptBuf, 3);
    attrib(gl, pt.a.meta, ptMeta, 4);
    gl.uniformMatrix4fv(pt.u.uMVP, false, mvp);
    gl.uniform1f(pt.u.uScale, h / 900 * 14);
    gl.uniform1f(pt.u.uTime, t);
    gl.uniform1f(pt.u.uReveal, reduced ? 1 : 1 - (smooth(0.1, 0.2, p) - smooth(0.36, 0.48, p)) * 0.85);
    gl.uniform1f(pt.u.uFocus, 71);
    gl.drawArrays(gl.POINTS, 0, 256);
    attrib(gl, pt.a.pos, ctr.pos, 3);
    attrib(gl, pt.a.meta, ctr.meta, 4);
    gl.uniform1f(pt.u.uReveal, 1);
    gl.drawArrays(gl.POINTS, 0, 1);
    gl.disableVertexAttribArray(pt.a.pos); gl.disableVertexAttribArray(pt.a.meta);
    return cam;
  }

  // ----- 2D fallback (no WebGL) -----
  const fb = gl ? null : cv.getContext('2d');
  function draw2D(p, t) {
    fitCanvas(cv, 2);
    const w = cv.width, h = cv.height;
    const aspect = w / h;
    fb.fillStyle = '#0d070c';
    fb.fillRect(0, 0, w, h);
    const g = fb.createRadialGradient(w * 0.6, h * 0.5, 0, w * 0.6, h * 0.5, Math.max(w, h) * 0.6);
    g.addColorStop(0, 'rgba(70,20,40,.7)'); g.addColorStop(1, 'rgba(13,7,12,0)');
    fb.fillStyle = g; fb.fillRect(0, 0, w, h);
    const cx = aspect > 1.15 ? w * 0.66 : w * 0.5, cy = aspect > 1.15 ? h * 0.5 : h * 0.3;
    const s = Math.min(w, h) / 22;
    fb.strokeStyle = 'rgba(242,231,210,.08)';
    for (let r = 1; r <= 10; r++) { fb.beginPath(); fb.arc(cx, cy, r * 0.92 * s, 0, Math.PI * 2); fb.stroke(); }
    const sc = [];
    for (let n = 1; n <= 256; n++) {
      const [x, y] = P[n - 1];
      const st = status(n);
      const X = cx + x * s, Y = cy + y * s;
      sc.push([X, Y]);
      fb.strokeStyle = st === 1 || st === 2 ? 'rgba(243,197,94,.18)' : 'rgba(160,140,120,.06)';
      fb.beginPath(); fb.moveTo(cx, cy); fb.lineTo(X, Y); fb.stroke();
    }
    for (let n = 1; n <= 256; n++) {
      const st = status(n);
      const [X, Y] = sc[n - 1];
      const r = st === 0 ? 1.6 : st === 3 ? 1.1 : 2.5 + prizeNorm(n) * 4;
      fb.fillStyle = st === 0 ? '#76675f' : st === 3 ? 'rgba(110,95,90,.6)' : '#f3c55e';
      if (st === 1 || st === 2) { fb.shadowColor = '#f3c55e'; fb.shadowBlur = 12; }
      fb.beginPath(); fb.arc(X, Y, r * (w / cv.clientWidth), 0, Math.PI * 2); fb.fill();
      fb.shadowBlur = 0;
      if (st === 2) { fb.strokeStyle = '#8cf2e4'; fb.beginPath(); fb.arc(X, Y, (r + 3) * (w / cv.clientWidth), 0, Math.PI * 2); fb.stroke(); }
    }
    fb.fillStyle = '#fff3d6'; fb.shadowColor = '#f3c55e'; fb.shadowBlur = 30;
    fb.beginPath(); fb.arc(cx, cy, 6, 0, Math.PI * 2); fb.fill(); fb.shadowBlur = 0;
    // fake an mvp for labels
    mvp = { flat: true, cx: cx / w, cy: cy / h, s: s / w, sy: s / h };
    return { dive: 0 };
  }

  // ----- labels + hilbert dive -----
  const LABELS = [
    { n: 1, t: () => '#1 · solved in 2015', always: false },
    { n: 66, t: () => '#66 · front-run, Sep 2024', always: false },
    { n: 71, t: () => `#71 · ${fmtBtc(byN(71).sats)} BTC · open`, always: true },
    { n: 135, t: () => '#135 · solved Jul 2026', always: false },
    { n: 140, t: () => `#140 · ${fmtBtc(byN(140).sats)} BTC · key public`, always: false },
    { n: 160, t: () => `#160 · ${fmtBtc(byN(160).sats)} BTC`, always: true },
  ];
  let hilbert = null;
  function hilbertPts(order) {
    const N = 1 << order, pts = [];
    for (let d = 0; d < N * N; d++) { const [x, y] = d2xy(N, d); pts.push([(x + 0.5) / N - 0.5, (y + 0.5) / N - 0.5]); }
    return pts;
  }
  function project(pos, w, h) {
    if (!mvp) return null;
    if (mvp.flat) return [(mvp.cx + pos[0] * mvp.s) * w, (mvp.cy + pos[1] * mvp.sy) * h, 10];
    return m4.project(mvp, pos, w, h);
  }
  function drawLabels(p, t, dive) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (fitCanvas(lc, 2)) {}
    const w = lc.width, h = lc.height;
    ctx.clearRect(0, 0, w, h);
    const labelA = reduced ? 1 : smooth(0.46, 0.56, p) * (1 - smooth(0.7, 0.76, p));
    const always = reduced ? 1 : (1 - smooth(0.12, 0.2, p)) + smooth(0.46, 0.56, p) * (1 - smooth(0.7, 0.76, p));
    ctx.font = `italic ${15 * dpr}px "IM Fell English", Georgia, serif`;
    for (const L of LABELS) {
      const a = L.always ? Math.max(labelA, always * 0.9) : labelA;
      if (a < 0.01) continue;
      const s = project(P[L.n - 1], w, h);
      if (!s || s[0] < 0 || s[0] > w * 0.86 || s[1] < h * 0.1 || s[1] > h * 0.88) continue;
      const portrait = w / h < 1.15;
      if (portrait ? (L.n !== 71 || s[1] > h * 0.44) : s[0] < w * 0.56) continue;
      const dx = 26 * dpr, dy = -22 * dpr;
      ctx.globalAlpha = a;
      ctx.strokeStyle = 'rgba(242,231,210,.45)';
      ctx.lineWidth = dpr;
      ctx.beginPath(); ctx.moveTo(s[0] + 6 * dpr, s[1] - 5 * dpr); ctx.lineTo(s[0] + dx, s[1] + dy); ctx.lineTo(s[0] + dx + 10 * dpr, s[1] + dy); ctx.stroke();
      ctx.fillStyle = L.n === 71 ? '#ffdf91' : '#f2e7d2';
      ctx.fillText(L.t(), s[0] + dx + 14 * dpr, s[1] + dy + 5 * dpr);
    }
    ctx.globalAlpha = 1;
    // dive: the map unfolds out of #71
    if (dive > 0.25) {
      const s = project(P[70], w, h);
      if (s) {
        const k = smooth(0.25, 1, dive);
        const order = k < 0.5 ? 4 : 5;
        if (!hilbert || hilbert.order !== order) hilbert = { order, pts: hilbertPts(order) };
        const size = lerp(30 * dpr, Math.max(w, h) * 1.25, ease.in(k));
        const cx = lerp(s[0], w / 2, k), cy = lerp(s[1], h / 2, k);
        const pts = hilbert.pts;
        const shown = Math.floor(pts.length * smooth(0.0, 0.8, k));
        ctx.globalAlpha = smooth(0, 0.3, k) * (1 - smooth(0.92, 1, k) * 0.3);
        ctx.strokeStyle = '#f3c55e';
        ctx.lineWidth = 1.3 * dpr;
        ctx.shadowColor = '#f3c55e';
        ctx.shadowBlur = 10 * dpr;
        ctx.beginPath();
        for (let i = 0; i < shown; i++) {
          const X = cx + pts[i][0] * size, Y = cy + pts[i][1] * size;
          i ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y);
        }
        ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.globalAlpha = smooth(0.4, 0.9, k) * 0.5;
        ctx.strokeStyle = 'rgba(242,231,210,.5)';
        ctx.lineWidth = dpr;
        ctx.strokeRect(cx - size / 2, cy - size / 2, size, size);
        ctx.globalAlpha = 1;
      }
    }
  }

  // ----- loop -----
  function onScroll() {
    const r = section.getBoundingClientRect();
    const total = section.offsetHeight - window.innerHeight;
    target = clamp(-r.top / Math.max(1, total));
  }
  let lastBeat = -1;
  function setBeat(p) {
    const b = p < 0.17 ? 0 : p < 0.44 ? 1 : p < 0.7 ? 2 : 3;
    if (b !== lastBeat) { beats.forEach((el, i) => el.classList.toggle('on', i === b)); lastBeat = b; }
  }
  let running = true, visible = true;
  function frame(now) {
    if (!running) return;
    requestAnimationFrame(frame);
    if (!visible) return;
    const t = (now - t0) / 1000;
    progress += (target - progress) * 0.085;
    mouse[0] += (mouseT[0] - mouse[0]) * 0.04; mouse[1] += (mouseT[1] - mouse[1]) * 0.04;
    const cam = gl ? drawGL(progress, t) : draw2D(progress, t);
    drawLabels(progress, t, cam.dive);
    setBeat(progress);
    bar.style.transform = `scaleX(${progress})`;
  }

  if (gl) { try { build(); } catch (e) { console.warn('hero GL failed', e); } }
  if (reduced) {
    beats.forEach((el) => el.classList.add('on'));
    const once = () => { const cam = gl ? drawGL(0.55, 3) : draw2D(0.55, 3); drawLabels(0.55, 3, 0); };
    once();
    window.addEventListener('resize', once);
    return { refresh: once };
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll);
  window.addEventListener('pointermove', (e) => { mouseT = [e.clientX / innerWidth - 0.5, e.clientY / innerHeight - 0.5]; }, { passive: true });
  new IntersectionObserver((es) => { visible = es[0].isIntersecting; }, { rootMargin: '100px' }).observe(section);
  onScroll();
  progress = target;
  requestAnimationFrame(frame);
  return { refresh() { if (gl) build(); } };
}
