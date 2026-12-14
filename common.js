/* What every page of the CAPRA site shares: the goat sprite, which stands still unless something happens and,
   in the title of a page, turns its head towards the pointer; the goat of the shell in the footer; and the
   transitions between pages, which keep the navigation and the goat in place and slide the page in the
   direction of the menu.  Loaded in the head, so that the transitions are set up before the first frame. */
(function () {
'use strict';
const ROOT = new URL('.', document.currentScript.src);
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

/* ---- the goat of the sprite sheet: rows of animations, frame durations in ms ---- */
const ANIM = {idle: [0, [280, 110, 110, 140, 140, 320]], 'running-right': [1, [120, 120, 120, 120, 120, 120, 120, 220]],
  'running-left': [2, [120, 120, 120, 120, 120, 120, 120, 220]], waving: [3, [140, 140, 140, 280]], jumping: [4, [140, 140, 140, 140, 280]],
  failed: [5, [140, 140, 140, 140, 140, 140, 140, 240]], waiting: [6, [150, 150, 150, 150, 150, 260]], review: [8, [150, 150, 150, 150, 150, 280]]};
const cell = (el, row, col) => { el.style.backgroundPosition = (col * 100 / 7) + '% ' + (row * 100 / 10) + '%'; };
/** A goat that stands still: play runs an animation once (then another, if given) and stops on the first
    frame of idle; loop repeats one until still; look turns the head towards an angle, 0 up, 90 right. */
function sprite(el) {
  let timer = 0;
  const still = () => { clearTimeout(timer); cell(el, 0, 0); };
  const run = (name, after, forever) => {
    clearTimeout(timer);
    const [row, dur] = ANIM[name];
    if (calm) { cell(el, row, 0); timer = setTimeout(still, 900); return; }
    let f = 0;
    const step = () => {
      cell(el, row, f);
      const d = dur[f++];
      timer = setTimeout(f < dur.length ? step : forever ? () => run(name, null, true) : after ? () => run(after) : still, d);
    };
    step();
  };
  const look = deg => { clearTimeout(timer); const d = Math.round(((deg % 360) + 360) % 360 / 22.5) % 16; cell(el, 9 + Math.floor(d / 8), d % 8); };
  still();
  return {play: (name, after) => run(name, after, false), loop: name => run(name, null, true), still, look};
}
/** The goat of a title: still, and its head follows a mouse or a pen; it looks ahead again when the pointer
    leaves the window or comes close to its head. */
function gaze(el) {
  const s = sprite(el);
  let last = null;
  const aim = () => {
    const ev = last; last = null;
    const r = el.getBoundingClientRect();
    if (!r.width) return;
    const dx = ev.clientX - (r.left + r.width * .62), dy = ev.clientY - (r.top + r.height * .3);
    if (Math.hypot(dx, dy) < r.width * .22) s.still(); else s.look(Math.atan2(dx, -dy) * 180 / Math.PI);
  };
  addEventListener('pointermove', ev => { if (ev.pointerType === 'touch') return; if (!last) requestAnimationFrame(aim); last = ev; }, {passive: true});
  document.addEventListener('mouseout', ev => { if (!ev.relatedTarget) s.still(); });
  addEventListener('blur', () => s.still());
  return s;
}

/* ---- go-goat's goat (assets/goats.json), for the games page ---- */
let goats = null;
const loadGoats = () => goats || (goats = fetch(new URL('assets/goats.json', ROOT)).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }));

/* ---- transitions between pages ---- */
const ORDER = ['', 'how/', 'paper/', 'solutions/', 'games/'];  /* as in the navigation */
function place(url) {
  const path = new URL(url, location.href).pathname.replace(/index\.html$/, '');
  return path.startsWith(ROOT.pathname) ? ORDER.indexOf(path.slice(ROOT.pathname.length)) : -1;
}
/* The navigation and the goat take part only when they are on screen: one scrolled away would fly in. */
function nameShared() {
  for (const [sel, name] of [['.nav', 'nav'], ['.vt-goat', 'goat']]) {
    const el = document.querySelector(sel);
    if (!el) continue;
    const r = el.getBoundingClientRect();
    el.style.viewTransitionName = r.bottom > 0 && r.top < innerHeight ? name : 'none';
  }
}
addEventListener('pageswap', ev => { if (ev.viewTransition) nameShared(); });
addEventListener('pagereveal', ev => {
  if (!ev.viewTransition) return;
  nameShared();
  try {
    const from = window.navigation && navigation.activation && navigation.activation.from;
    if (!from || !ev.viewTransition.types) return;
    const a = place(from.url), b = place(location.href);
    if (a >= 0 && b >= 0 && a !== b) ev.viewTransition.types.add(b > a ? 'forward' : 'backward');
  } catch (err) { /* the plain transition */ }
});

/* ---- the theme: the system's until the visitor picks the other one; the pick is kept while it differs from the
   system's, so that picking the system's theme again follows the system again.  The head of every page sets it
   before the first paint. ---- */
const THEME = 'capra-theme', SYSTEM = matchMedia('(prefers-color-scheme: light)');
const system = () => SYSTEM.matches ? 'light' : 'dark';
const theme = () => document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  const b = document.querySelector('.nav .theme');
  if (b) { const other = t === 'light' ? 'dark' : 'light'; b.title = `Switch to the ${other} theme`; b.setAttribute('aria-label', b.title); }
}
function picked() { try { return localStorage.getItem(THEME); } catch (err) { return null; } }
SYSTEM.addEventListener('change', () => { if (!picked()) setTheme(system()); });
addEventListener('storage', ev => { if (ev.key === THEME) setTheme(ev.newValue || system()); });

document.addEventListener('DOMContentLoaded', () => {
  const head = document.querySelector('.goat.vt-goat');
  if (head) window.CAPRA.title = gaze(head);
  setTheme(theme());
  const sw = document.querySelector('.nav .theme');
  if (sw) sw.addEventListener('click', () => {
    const t = theme() === 'light' ? 'dark' : 'light';
    setTheme(t);
    try { if (t === system()) localStorage.removeItem(THEME); else localStorage.setItem(THEME, t); } catch (err) { /* kept for this page only */ }
  });
});

window.CAPRA = {ROOT, calm, $, esc, sprite, gaze, loadGoats, COL: ['#c65a4c', '#dcae4a', '#6f97bd', '#8db07a', '#d59bb0'], INK: '#121318'};
})();
