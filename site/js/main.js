import { state, refreshLive, SNAPSHOT_TIME } from './data.js';
import { initHero } from './hero.js';
import { initMap } from './map.js';
import { initHeist } from './heist.js';
import { initSound } from './audio.js';
import { fillStats, initBoard, initJoin, initScale, initHow, initProof, initDash, initToken, initCta } from './sections.js';

const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const safe = (name, fn) => { try { return fn(); } catch (e) { console.error(name, e); return null; } };

const sound = safe('sound', initSound) || { cue() {}, on: false };
fillStats();
const hero = safe('hero', () => initHero({ reduced }));
const map = safe('map', () => initMap({ reduced }));
const board = safe('board', () => initBoard({ onPick: (n, e) => { map && map.show(n); go('#map', e); } }));
safe('join', () => initJoin({ map, sound }));
const scale = safe('scale', initScale);
safe('heist', () => initHeist({ reduced, sound }));
safe('how', initHow);
safe('proof', () => initProof({ reduced }));
safe('dash', () => initDash({ reduced, sound }));
safe('token', initToken);
safe('cta', () => initCta({ reduced }));

// loader
const loader = document.getElementById('loader');
const done = () => loader.classList.add('gone');
(document.fonts ? Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 1600))]) : Promise.resolve()).then(() => setTimeout(done, reduced ? 0 : 450));

// live data (falls back to the labelled snapshot)
refreshLive().then((ok) => {
  fillStats();
  if (ok) { board && board.render(); hero && hero.refresh(); map && map.refresh(); scale && scale.refresh(); }
  document.getElementById('foot-when').textContent = ok ? 'just now (frontier puzzles) and ' + SNAPSHOT_TIME + ' (full board)' : SNAPSHOT_TIME;
});

// header state + section highlight
const header = document.getElementById('top');
const navLinks = [...document.querySelectorAll('nav a')];
addEventListener('scroll', () => header.classList.toggle('solid', scrollY > innerHeight * 0.6), { passive: true });
const io = new IntersectionObserver((es) => es.forEach((e) => {
  if (e.isIntersecting) navLinks.forEach((a) => a.classList.toggle('here', a.getAttribute('href') === '#' + e.target.id));
}), { rootMargin: '-45% 0px -50% 0px' });
['board', 'map', 'heist', 'how', 'token'].forEach((id) => io.observe(document.getElementById(id)));

// reveal on scroll
const rv = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); rv.unobserve(e.target); } }), { threshold: 0.12 });
document.querySelectorAll('.sec-head, .trio, .big-line, .steps li, .risks article, .uses div, .dash > div, .calc, .proof, .split, .join-grid > *').forEach((el) => { el.classList.add('rv'); rv.observe(el); });

// page transitions: a chart-fold wipe from the click point
const wipe = document.getElementById('wipe');
function go(hash, e) {
  const el = document.querySelector(hash);
  if (!el) return;
  if (reduced) { el.scrollIntoView(); return; }
  const x = e && e.clientX ? e.clientX : innerWidth / 2, y = e && e.clientY ? e.clientY : innerHeight / 2;
  wipe.style.setProperty('--wx', x + 'px'); wipe.style.setProperty('--wy', y + 'px');
  wipe.classList.remove('go'); void wipe.offsetWidth; wipe.classList.add('go');
  sound.cue('tick');
  setTimeout(() => { el.scrollIntoView({ behavior: 'instant', block: 'start' }); if (hash === '#map') document.getElementById('map-gl').focus({ preventScroll: true }); }, 400);
  setTimeout(() => wipe.classList.remove('go'), 950);
}
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-nav]');
  if (!a) return;
  e.preventDefault();
  go(a.getAttribute('href'), e);
});
// when you start mining, offer the jump to your scanner
document.getElementById('mine').addEventListener('click', () => { if (document.getElementById('mine').getAttribute('aria-pressed') === 'true') setTimeout(() => map && map.focusMine(), 50); });
