import { state, byN, open, totals, CREW, work, etaSeconds, fmtBtc, fmtUsd, fmtInt, fmtDuration, sci, sup, esc, rng, hash32, CREWS, handle } from './data.js';
import { fitCanvas, clamp, smooth, lerp } from './gl.js';

// ---------- stats in copy ----------
export function fillStats() {
  const T = totals();
  const set = (k, v) => document.querySelectorAll(`[data-stat="${k}"]`).forEach((el) => (el.textContent = v));
  set('usdM', (T.usd / 1e6).toFixed(1));
  set('open', T.open);
  set('solved', T.solved);
  set('btc', fmtInt(T.btc));
  set('p71', fmtBtc(byN(71).sats));
  const src = document.getElementById('data-src');
  src.textContent = state.liveNote || src.textContent;
  src.classList.toggle('live', state.live);
}

// ---------- board ----------
export function initBoard({ onPick }) {
  const feat = document.getElementById('board-feature');
  const grid = document.getElementById('board-grid');
  let filter = 'all';
  function difficulty(p) {
    return p.pub ? `≈2${sup(Math.round((p.n - 1) / 2 + 1))} kangaroo steps` : `2${sup(p.n - 1)} keys to search`;
  }
  function render() {
    const F = [
      { n: 71, why: 'The smallest open puzzle. Address only, so it’s pure brute force: every key checked once.' },
      { n: 140, why: 'Its public key is out there, so kangaroo maths cuts the work to a square root. Our flagship long shot.' },
      { n: 160, why: 'The biggest prize on the board. Realistically out of reach with today’s computers, but it’s glowing.' },
    ];
    feat.innerHTML = F.map(({ n, why }) => {
      const p = byN(n);
      const frac = CREW.targets[n] || 0;
      return `<button class="vault rv" data-n="${n}" aria-label="Open the map of puzzle ${n}">
        <span class="tag ${p.pub ? 'pub' : ''}">${p.pub ? 'Public key known' : 'Address only'}</span>
        <span class="num">#${n}</span>
        <p class="prize">${fmtBtc(p.sats)} BTC</p>
        <span class="usd">≈ ${fmtUsd((p.sats / 1e8) * state.btcUsd)} · ${difficulty(p)}</span>
        <p class="why">${why}</p>
        <div class="bar"><i data-w="${Math.max(frac * 100 * (p.pub ? 1 : 1), 0.4)}"></i></div>
        <div class="meta"><span>${frac ? (frac * 100).toFixed(2) + '% searched (demo)' : 'not targeted yet'}</span><span>ETA ${fmtDuration(etaSeconds(p))}</span></div>
      </button>`;
    }).join('');
    let list;
    if (filter === 'solved') list = state.puzzles.filter((p) => p.solved && p.date >= '2023-01-01').sort((a, b) => b.date.localeCompare(a.date));
    else list = open().filter((p) => filter === 'all' || (filter === 'pub' ? p.pub : !p.pub));
    grid.innerHTML = list.map((p) => p.solved
      ? `<div class="cell solved"><b>#${p.n}</b><span>${fmtBtc(byN(p.n).n * 1e7)} BTC claimed</span><small>solved ${esc(p.date)}</small></div>`
      : `<button class="cell ${p.pub ? 'pub' : ''}" data-n="${p.n}" aria-label="Puzzle ${p.n}, ${fmtBtc(p.sats)} BTC${p.pub ? ', public key known' : ''}">
          <b>#${p.n}</b><span>${fmtBtc(p.sats)} BTC · ${fmtUsd((p.sats / 1e8) * state.btcUsd)}</span><small>ETA at crew speed: ${fmtDuration(etaSeconds(p))}</small></button>`).join('');
    requestAnimationFrame(() => feat.querySelectorAll('.bar i').forEach((i) => (i.style.width = i.dataset.w + '%')));
    feat.querySelectorAll('.rv').forEach((el) => el.classList.add('in'));
  }
  document.querySelectorAll('[data-filter]').forEach((b) => b.addEventListener('click', () => {
    filter = b.dataset.filter;
    document.querySelectorAll('[data-filter]').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); });
    render();
  }));
  document.getElementById('board').addEventListener('click', (e) => {
    const el = e.target.closest('[data-n]');
    if (el) onPick(Number(el.dataset.n), e);
  });
  render();
  return { render };
}

// ---------- join (real browser search) ----------
export function initJoin({ map, sound }) {
  const btn = document.getElementById('mine');
  const lbl = btn.querySelector('.lbl');
  const list = document.getElementById('stream');
  const idle = document.getElementById('stream-idle');
  const rate = document.getElementById('my-rate'), total = document.getElementById('my-total'), hits = document.getElementById('my-hits');
  let worker = null, running = false, checked = 0, queue = [], rates = [];
  const p71 = byN(71);
  function start() {
    try {
      worker = worker || new Worker('js/search-worker.js');
    } catch (e) { lbl.textContent = 'Workers unavailable here'; return; }
    // a random starting point inside puzzle #71's range: [2^70, 2^71)
    const rnd = crypto.getRandomValues(new Uint32Array(3));
    let off = (BigInt(rnd[0] & 0x3f) << 64n) | (BigInt(rnd[1]) << 32n) | BigInt(rnd[2]);
    const from = (1n << 70n) + off;
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.type !== 'progress') return;
      checked += m.checked;
      rates.push(m.checked / (m.ms / 1000)); if (rates.length > 8) rates.shift();
      queue.push(...m.samples.filter((_, i) => i % 2 === 0));
      if (queue.length > 60) queue.splice(0, queue.length - 60);
      if (m.hit) hits.textContent = '1';
    };
    worker.postMessage({ type: 'start', from: '0x' + from.toString(16), to: '0x' + (from + (1n << 40n)).toString(16), address: p71.addr });
    running = true;
    btn.setAttribute('aria-pressed', 'true');
    lbl.textContent = 'Searching #71 · tap to stop';
    idle.hidden = true;
    map.setMine(true);
  }
  function stop() {
    if (worker) worker.postMessage({ type: 'stop' });
    running = false;
    btn.setAttribute('aria-pressed', 'false');
    lbl.textContent = 'Start searching';
    map.setMine(false);
  }
  btn.addEventListener('click', () => (running ? stop() : start()));
  setInterval(() => {
    if (!running) return;
    const r = rates.reduce((a, b) => a + b, 0) / Math.max(1, rates.length);
    rate.textContent = fmtInt(r);
    total.textContent = fmtInt(checked);
    for (let i = 0; i < 2 && queue.length; i++) {
      const [k, addr] = queue.shift();
      const li = document.createElement('li');
      li.innerHTML = `<span>0x${k}</span><span>${addr.slice(0, 12)}…</span>`;
      list.prepend(li);
      sound.cue('key');
    }
    while (list.children.length > 26) list.lastChild.remove();
  }, 110);
}

// ---------- scale ----------
export function initScale() {
  const keys71 = Math.pow(2, 70);
  const rungs = [
    { nm: 'Keys your browser checks in a day', v: 40000 * 86400, me: true },
    { nm: 'People who have ever lived', v: 1.17e11 },
    { nm: 'Grains of sand on Earth’s beaches', v: 7.5e18 },
    { nm: 'Keys in puzzle #71', v: keys71, us: true },
    { nm: 'Stars in the observable universe (low estimate)', v: 1e22 },
    { nm: 'Kangaroo steps for #140', v: 2 * Math.sqrt(Math.pow(2, 139)), us: true },
    { nm: 'Keys in puzzle #160', v: Math.pow(2, 159) },
  ];
  const max = Math.log10(Math.pow(2, 159));
  const el = document.getElementById('ladder');
  el.innerHTML = rungs.map((r) => `<div class="rung ${r.me ? 'me' : ''} ${r.us ? 'us' : ''}"><span class="nm">${r.nm}</span><span class="tr"><i data-w="${(Math.log10(r.v) / max) * 100}"></i></span><span class="vl">${sci(r.v)}</span></div>`).join('');
  new IntersectionObserver((es, o) => { if (es[0].isIntersecting) { el.querySelectorAll('i').forEach((i, k) => setTimeout(() => (i.style.width = i.dataset.w + '%'), k * 120)); o.disconnect(); } }, { threshold: 0.3 }).observe(el);
  const s = document.getElementById('gpus');
  const out = document.getElementById('gpus-out');
  const exp = document.getElementById('calc-exp'), yr = document.getElementById('calc-year'), pz = document.getElementById('calc-prize');
  const upd = () => {
    const g = Math.round(Math.pow(10, Number(s.value)));
    s.style.setProperty('--p', (Number(s.value) / 7) * 100 + '%');
    out.textContent = fmtInt(g) + (g === 1 ? '' : '');
    const speed = g * 5e9;
    exp.textContent = fmtDuration(keys71 / 2 / speed);
    const p = Math.min(1, (speed * 31557600) / keys71);
    yr.textContent = p >= 1 ? 'certain' : p > 0.01 ? (p * 100).toFixed(p > 0.1 ? 0 : 1) + '%' : '1 in ' + (1 / p > 1e6 ? sci(1 / p) : fmtInt(1 / p));
    pz.textContent = fmtUsd((byN(71).sats / 1e8) * state.btcUsd);
  };
  s.addEventListener('input', upd);
  upd();
  return { refresh: upd };
}

// ---------- how it works ----------
const STEPS = [
  ['Pick a puzzle', 'The board shows every open puzzle with its prize, its difficulty and how long the crew would take.', '<rect x="8" y="14" width="40" height="32" rx="4"/><path d="M8 24h40M20 14v32M36 14v32"/><circle cx="28" cy="35" r="4"/>'],
  ['Join the crew', 'Bond $KEYS, run the client on your GPU. A coordinator hands you a slice of the map; Solana records it.', '<path d="M22 12h12M24 12v-3h8v3"/><rect x="18" y="12" width="20" height="28" rx="5"/><path d="M28 20v12"/><circle cx="28" cy="26" r="3"/><path d="M20 46h16"/>'],
  ['Search and prove', 'Your computer checks every key in the slice and reports the 16 hidden checkpoints to prove it.', '<rect x="8" y="8" width="40" height="40" rx="3"/><path d="M8 21h40M8 35h40M21 8v40M35 8v40"/><path d="M12 15l3 3 4-5M40 42l3 3 4-5"/>'],
  ['Claim privately', 'When the key turns up, the claim goes sealed straight to a mining pool. No public waiting room.', '<path d="M6 40c10-22 34-22 44 0"/><path d="M10 40c8-16 28-16 36 0" stroke-dasharray="2 4"/><rect x="22" y="22" width="12" height="9" rx="2"/><path d="M25 22v-3a3 3 0 0 1 6 0v3"/>'],
  ['Split on chain', 'The program pays 80% to the crew by work done, 10% to the finder and 5% each to stakers and treasury.', '<circle cx="28" cy="12" r="5"/><path d="M28 17v8M28 25L12 40M28 25l16 15M28 25v15"/><circle cx="12" cy="44" r="4"/><circle cx="28" cy="44" r="4"/><circle cx="44" cy="44" r="4"/>'],
];
export function initHow() {
  document.getElementById('steps').innerHTML = STEPS.map(([h, p, svg]) => `<li class="rv"><svg viewBox="0 0 56 56" aria-hidden="true">${svg}</svg><h3>${h}</h3><p>${p}</p></li>`).join('');
  // split
  const sp = [['Crew, by work done', 80, '#f3c55e'], ['Finder', 10, '#ffdf91'], ['Stakers', 5, '#8cf2e4'], ['Treasury', 5, '#f2e7d2']];
  document.getElementById('split-bar').innerHTML = sp.map(([n, v, c]) => `<div style="flex:${v} 1 0;background:${c}">${v}%<span>${n}</span></div>`).join('');
  const s = byN(71).sats;
  const b = [Math.floor(s * 0.1), Math.floor(s * 0.05), Math.floor(s * 0.05)];
  document.getElementById('split-eg').innerHTML = `If puzzle #71 fell today: ${fmtBtc(s, 4)} BTC → crew ${fmtBtc(s - b[0] - b[1] - b[2], 4)} · finder ${fmtBtc(b[0], 4)} · stakers ${fmtBtc(b[1], 4)} · treasury ${fmtBtc(b[2], 4)}. A worker who searched 1% of the crew’s total work gets ${fmtBtc((s - b[0] - b[1] - b[2]) / 100, 4)} BTC.`;
}

export function initProof({ reduced }) {
  const cv = document.getElementById('proof-cv');
  const c = cv.getContext('2d');
  const verdict = document.getElementById('proof-verdict');
  let mode = 'honest', t0 = performance.now();
  const R = rng(7);
  const cps = Array.from({ length: 16 }, () => R()).sort();
  document.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => {
    mode = b.dataset.mode; t0 = performance.now();
    document.querySelectorAll('[data-mode]').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', x === b); });
    if (reduced) draw(performance.now() + 99999);
  }));
  function draw(now) {
    fitCanvas(cv, 2);
    const w = cv.width, h = cv.height, dpr = w / cv.clientWidth;
    c.clearRect(0, 0, w, h);
    const pad = 28 * dpr, top = h * 0.36, bh = h * 0.26, bw = w - pad * 2;
    const T = 5.5;
    let s = reduced ? 1 : clamp(((now - t0) / 1000) / T);
    const skipFrom = 0.5;
    const lazy = mode === 'lazy';
    const scan = lazy && s > skipFrom ? 1 : s;
    // slice body
    c.fillStyle = 'rgba(242,231,210,.05)'; c.fillRect(pad, top, bw, bh);
    // searched area
    const searchedTo = lazy ? Math.min(s, skipFrom) : s;
    const g = c.createLinearGradient(pad, 0, pad + bw, 0);
    g.addColorStop(0, 'rgba(169,119,42,.55)'); g.addColorStop(1, 'rgba(243,197,94,.75)');
    c.fillStyle = g; c.fillRect(pad, top, bw * searchedTo, bh);
    if (lazy && s > skipFrom) {
      c.fillStyle = 'rgba(255,90,70,.08)'; c.fillRect(pad + bw * skipFrom, top, bw * (1 - skipFrom), bh);
      c.setLineDash([4 * dpr, 4 * dpr]); c.strokeStyle = 'rgba(255,90,70,.6)'; c.strokeRect(pad + bw * skipFrom, top, bw * (1 - skipFrom), bh); c.setLineDash([]);
      c.fillStyle = 'rgba(255,140,120,.9)'; c.font = `${12 * dpr}px Manrope, sans-serif`;
      c.fillText('skipped', pad + bw * 0.73, top + bh + 22 * dpr);
    }
    // ticks
    c.strokeStyle = 'rgba(242,231,210,.12)'; c.lineWidth = dpr;
    for (let i = 0; i <= 64; i++) { const x = pad + (bw * i) / 64; c.beginPath(); c.moveTo(x, top + bh); c.lineTo(x, top + bh + (i % 8 ? 4 : 9) * dpr); c.stroke(); }
    c.strokeStyle = 'rgba(242,231,210,.3)'; c.strokeRect(pad, top, bw, bh);
    // checkpoints
    let found = 0;
    cps.forEach((p) => {
      const x = pad + bw * p, y = top + bh / 2;
      const hit = p <= searchedTo;
      if (hit) found++;
      const shown = hit || s >= 1;
      if (hit) {
        const gg = c.createRadialGradient(x, y, 0, x, y, 16 * dpr); gg.addColorStop(0, 'rgba(140,242,228,.9)'); gg.addColorStop(1, 'rgba(140,242,228,0)');
        c.fillStyle = gg; c.beginPath(); c.arc(x, y, 16 * dpr, 0, 7); c.fill();
        c.fillStyle = '#dffffa'; c.beginPath(); c.arc(x, y, 3.2 * dpr, 0, 7); c.fill();
      } else if (shown) {
        c.strokeStyle = '#ff5a46'; c.lineWidth = 2 * dpr;
        c.beginPath(); c.moveTo(x - 5 * dpr, y - 5 * dpr); c.lineTo(x + 5 * dpr, y + 5 * dpr); c.moveTo(x + 5 * dpr, y - 5 * dpr); c.lineTo(x - 5 * dpr, y + 5 * dpr); c.stroke();
      } else {
        c.fillStyle = 'rgba(242,231,210,.12)'; c.beginPath(); c.arc(x, y, 2.4 * dpr, 0, 7); c.fill();
      }
    });
    // scanner
    if (s < 1) {
      const x = pad + bw * scan;
      c.strokeStyle = 'rgba(140,242,228,.95)'; c.lineWidth = 2 * dpr;
      c.beginPath(); c.moveTo(x, top - 12 * dpr); c.lineTo(x, top + bh + 12 * dpr); c.stroke();
    }
    c.fillStyle = 'rgba(242,231,210,.75)'; c.font = `${13 * dpr}px Manrope, sans-serif`;
    c.fillText('one slice of the map · 2⁴⁰ keys', pad, top - 18 * dpr);
    c.font = `600 ${13 * dpr}px "JetBrains Mono", monospace`;
    c.fillStyle = found === 16 ? '#8cf2e4' : 'rgba(242,231,210,.75)';
    c.textAlign = 'right'; c.fillText(`${found}/16 checkpoints`, pad + bw, top - 18 * dpr); c.textAlign = 'left';
    if (s >= 1) {
      verdict.className = 'proof-verdict ' + (found === 16 ? 'ok' : 'bad');
      verdict.textContent = found === 16 ? 'Proof accepted. 2⁴⁰ keys credited to your share.' : `Proof rejected: ${16 - found} checkpoints missing. 25% of the bond is slashed and the slice goes back on the map.`;
      if (!reduced && (now - t0) / 1000 > T + 2.4) t0 = now;
    } else { verdict.className = 'proof-verdict'; verdict.textContent = 'Searching…'; }
  }
  if (reduced) { draw(performance.now() + 99999); addEventListener('resize', () => draw(performance.now() + 99999)); return; }
  let vis = false;
  new IntersectionObserver((es) => (vis = es[0].isIntersecting)).observe(cv);
  const loop = (now) => { requestAnimationFrame(loop); if (vis) draw(now); };
  requestAnimationFrame(loop);
}

// ---------- dashboard (simulated) ----------
export function initDash({ reduced, sound }) {
  const odo = document.getElementById('odo');
  const spark = document.getElementById('spark');
  const sc = spark.getContext('2d');
  const feed = document.getElementById('feed');
  const lead = document.getElementById('lead');
  let speed = CREW.keysPerSec;
  const hist = Array.from({ length: 80 }, (_, i) => speed * (0.93 + 0.07 * Math.sin(i / 6) + (hash32(i) - 0.5) * 0.04));
  const digits = [];
  function buildOdo(str) {
    odo.innerHTML = '';
    digits.length = 0;
    for (const ch of str) {
      if (ch === ',') { const s = document.createElement('span'); s.className = 'sep'; s.textContent = ','; odo.appendChild(s); continue; }
      const d = document.createElement('span'); d.className = 'd';
      const col = document.createElement('i');
      col.innerHTML = Array.from({ length: 10 }, (_, k) => `<b>${k}</b>`).join('');
      d.appendChild(col); odo.appendChild(d); digits.push(col);
    }
  }
  function setOdo(v) {
    const s = fmtInt(v);
    if (odo.dataset.len !== String(s.length)) { buildOdo(s); odo.dataset.len = s.length; }
    let k = 0;
    for (const ch of s) { if (ch === ',') continue; digits[k++].style.transform = `translateY(${-Number(ch) * 1.1}em)`; }
    odo.setAttribute('aria-label', s + ' keys per second (simulated)');
  }
  function drawSpark() {
    fitCanvas(spark, 2);
    const w = spark.width, h = spark.height, dpr = w / spark.clientWidth;
    sc.clearRect(0, 0, w, h);
    const mn = Math.min(...hist) * 0.98, mx = Math.max(...hist) * 1.02;
    const X = (i) => (i / (hist.length - 1)) * w, Y = (v) => h - ((v - mn) / (mx - mn)) * (h - 8 * dpr) - 4 * dpr;
    const g = sc.createLinearGradient(0, 0, 0, h); g.addColorStop(0, 'rgba(243,197,94,.28)'); g.addColorStop(1, 'rgba(243,197,94,0)');
    sc.beginPath(); hist.forEach((v, i) => (i ? sc.lineTo(X(i), Y(v)) : sc.moveTo(X(i), Y(v)))); sc.lineTo(w, h); sc.lineTo(0, h); sc.closePath(); sc.fillStyle = g; sc.fill();
    sc.beginPath(); hist.forEach((v, i) => (i ? sc.lineTo(X(i), Y(v)) : sc.moveTo(X(i), Y(v)))); sc.strokeStyle = '#f3c55e'; sc.lineWidth = 1.6 * dpr; sc.stroke();
    const lx = X(hist.length - 1), ly = Y(hist[hist.length - 1]);
    sc.fillStyle = '#ffdf91'; sc.beginPath(); sc.arc(lx - 3 * dpr, ly, 3.5 * dpr, 0, 7); sc.fill();
  }
  let searched = CREW.targets[71];
  const crewShare = CREWS.slice(0, 6).map((n, i) => ({ n, v: 30 - i * 4.2 + hash32(i) * 3, w: Math.round(2600 / (i + 1.3)) }));
  function drawLead() {
    const tot = crewShare.reduce((a, b) => a + b.v, 0);
    crewShare.sort((a, b) => b.v - a.v);
    lead.innerHTML = crewShare.map((c, i) => `<li><em>${i + 1}</em><div><b>${c.n}</b><small>${fmtInt(c.w)} workers</small><div class="lb"><i style="width:${((c.v / crewShare[0].v) * 100).toFixed(1)}%"></i></div></div><span>${((c.v / tot) * 100).toFixed(1)}%</span></li>`).join('');
  }
  function stats() {
    document.getElementById('d-workers').textContent = fmtInt(CREW.workers + Math.round(Math.sin(performance.now() / 9000) * 40));
    document.getElementById('d-searched').textContent = (searched * 100).toFixed(4) + '%';
    document.getElementById('d-eta').textContent = fmtDuration((Math.pow(2, 70) * (1 - searched)) / 2 / speed);
    document.getElementById('d-140').textContent = fmtDuration(work(byN(140)) / speed);
  }
  function addEvent() {
    const i = Math.floor(Math.random() * 4096);
    const bad = Math.random() < 0.06;
    const li = document.createElement('li');
    if (bad) li.className = 'bad';
    const chunk = '0x' + (Math.floor(Math.random() * 0xffffff)).toString(16).padStart(6, '0') + '…';
    li.innerHTML = `<i></i><span>${bad ? `${handle(i)} · ${CREWS[i % 8]} · ${9 + (i % 6)}/16, bond slashed` : `${handle(i)} · ${CREWS[i % 8]} · chunk ${chunk} · 16/16`}</span><time>now</time>`;
    feed.prepend(li);
    [...feed.children].forEach((el, k) => { const tm = el.querySelector('time'); if (k) tm.textContent = k * 2 + 's'; });
    while (feed.children.length > 9) feed.lastChild.remove();
    if (!bad) { const c = crewShare.find((x) => x.n === CREWS[i % 8]); if (c) c.v += 0.05; }
    if (sound.on && feedVisible) sound.cue(bad ? 'tick' : 'chime');
  }
  let feedVisible = false;
  new IntersectionObserver((es) => (feedVisible = es[0].isIntersecting)).observe(feed);
  setOdo(speed); drawSpark(); drawLead(); stats();
  for (let k = 0; k < 7; k++) addEvent();
  if (reduced) { setInterval(() => { stats(); }, 5000); addEventListener('resize', drawSpark); return; }
  setInterval(() => {
    speed = CREW.keysPerSec * (0.965 + 0.035 * Math.sin(performance.now() / 7000) + (Math.random() - 0.5) * 0.01);
    hist.push(speed); hist.shift();
    searched += (speed * 1.2) / Math.pow(2, 70);
    setOdo(speed); drawSpark(); stats();
  }, 1200);
  (function tick() { addEvent(); setTimeout(tick, 900 + Math.random() * 1600); })();
  setInterval(drawLead, 4000);
  addEventListener('resize', drawSpark);
}

// ---------- token ----------
export function initToken() {
  const A = [['Crew rewards, per proven slice', 40, '#f3c55e'], ['Community and liquidity', 20, '#8cf2e4'], ['Treasury (DAO)', 15, '#f2e7d2'], ['Team, 1-year cliff, 3-year vest', 15, '#a9772a'], ['Early hunters and partners', 10, '#5e8f89']];
  const svg = document.getElementById('alloc-ring');
  let a0 = -Math.PI / 2, out = '';
  const R = 84, r = 58;
  for (const [, v, c] of A) {
    const a1 = a0 + (v / 100) * Math.PI * 2 - 0.02;
    const p = (a, rad) => `${100 + Math.cos(a) * rad},${100 + Math.sin(a) * rad}`;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    out += `<path d="M${p(a0, R)}A${R},${R} 0 ${large} 1 ${p(a1, R)}L${p(a1, r)}A${r},${r} 0 ${large} 0 ${p(a0, r)}Z" fill="${c}"/>`;
    a0 = a1 + 0.02;
  }
  out += `<text x="100" y="96" text-anchor="middle" fill="#f2e7d2" font-family="Fraunces, Georgia, serif" font-size="22">1B</text><text x="100" y="116" text-anchor="middle" fill="#9a8b78" font-family="Manrope, sans-serif" font-size="11">$KEYS, fixed</text>`;
  svg.innerHTML = out;
  document.getElementById('alloc-list').innerHTML = A.map(([n, v, c]) => `<li><i style="background:${c}"></i><span>${n}</span><b>${v}%</b></li>`).join('');
}

// ---------- CTA compass ----------
export function initCta({ reduced }) {
  const cv = document.getElementById('cta-cv');
  const c = cv.getContext('2d');
  const R = rng(3);
  const stars = Array.from({ length: 140 }, () => [R(), R(), R()]);
  let vis = false;
  function draw(t) {
    fitCanvas(cv, 2);
    const w = cv.width, h = cv.height, dpr = w / cv.clientWidth;
    c.clearRect(0, 0, w, h);
    for (const [x, y, s] of stars) {
      c.fillStyle = `rgba(242,231,210,${0.15 + 0.35 * s * (0.6 + 0.4 * Math.sin(t * (0.5 + s) + s * 40))})`;
      c.fillRect(x * w, y * h, 1.6 * dpr * s + 0.5, 1.6 * dpr * s + 0.5);
    }
    const cx = w / 2, cy = h / 2, r = Math.min(w, h) * 0.42;
    c.save(); c.translate(cx, cy); c.rotate(t * 0.02);
    c.strokeStyle = 'rgba(243,197,94,.16)'; c.lineWidth = dpr;
    for (const k of [1, 0.82, 0.6]) { c.beginPath(); c.arc(0, 0, r * k, 0, 7); c.stroke(); }
    for (let i = 0; i < 64; i++) { const a = (i / 64) * Math.PI * 2; const l = i % 8 ? 0.96 : 0.9; c.beginPath(); c.moveTo(Math.cos(a) * r * l, Math.sin(a) * r * l); c.lineTo(Math.cos(a) * r, Math.sin(a) * r); c.stroke(); }
    c.strokeStyle = 'rgba(243,197,94,.1)';
    for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; c.beginPath(); c.moveTo(0, 0); c.lineTo(Math.cos(a) * r * 0.6, Math.sin(a) * r * 0.6); c.stroke(); }
    c.restore();
    // sweeping radar wedge
    const a = t * 0.5;
    const g = c.createConicGradient ? c.createConicGradient(a, cx, cy) : null;
    if (g) { g.addColorStop(0, 'rgba(140,242,228,.12)'); g.addColorStop(0.08, 'rgba(140,242,228,0)'); g.addColorStop(1, 'rgba(140,242,228,0)'); c.fillStyle = g; c.beginPath(); c.arc(cx, cy, r, 0, 7); c.fill(); }
  }
  if (reduced) { draw(2); addEventListener('resize', () => draw(2)); return; }
  new IntersectionObserver((es) => (vis = es[0].isIntersecting)).observe(cv);
  const loop = (now) => { requestAnimationFrame(loop); if (vis) draw(now / 1000); };
  requestAnimationFrame(loop);
}
