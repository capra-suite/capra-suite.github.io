/* go-goat in the page: the game of the go-goat command of the CAPRA shell, ported line by line from
   src/app/goat_run.cpp (the world, the crates, the jump, the autopilot of the demo and the frame) and
   src/app/goat_game.cpp (the keys, thirty frames a second, the screens).  The frame is the terminal's: a grid
   of cells, each a glyph or, for the goat, a sextant of 2 x 3 pixels in the colours of
   src/app/pet_sprites.cpp, which build_assets.py copies to assets/goats.json.  Only the words of the hints
   change, since a page has no q to go back to the shell.

   Distances are in columns and heights in rows, both counted from the goat: an obstacle `position` columns
   ahead has its left edge that far right of the goat's, and a height is how far a cell is above the row the
   hooves stand on.  The goat keeps its column, and the world slides past it. */
(function (global) {
'use strict';

const FPS = 30;
/* A jump lasts 25 frames and reaches 9 rows: three crates are 7 rows tall, and the goat is wide. */
const JUMP_VELOCITY = 1.55, GRAVITY = 0.12, DROP_GRAVITY = 0.36;
/* From 24 columns a second to 51, over two and a half minutes. */
const START_SPEED = 0.8, TOP_SPEED = 1.7, ACCELERATION = (TOP_SPEED - START_SPEED) / (150.0 * FPS);
/* A jump pressed this many frames before landing happens on landing. */
const JUMP_BUFFER_FRAMES = 4;
const SCORE_PER_COLUMN = 0.4;
/* Crates are dealt this far ahead; the free ground after an obstacle is a jump's length, a margin and a
   random share of the spread.  Clouds drift at a quarter of the ground's speed. */
const HORIZON = 160.0, FIRST_POSITION = 70.0, GAP_MARGIN = 8.0, GAP_SPREAD = 1.3, GAP_EXTRA = 14.0;
const CLOUD_PARALLAX = 0.25;
const CRATE_WIDTH = 5, CRATE_BOTTOM = '|/_\\|', CRATE_TOP = '|\\ /|', CRATE_LID = ' ___ ';
const GOAT_COLUMN = 4, FIELD_MARGIN = 2, WIDEST_FIELD = 150, NARROWEST_FIELD = 60;
/* The window a jump must be free to start from for a shape to be dealt. */
const CLEARING_WINDOW = 3;
/* Capretto's goat: standing as idle starts, running as running-right does, leaping as its frame 6 does,
   and with its head down after the crash, under the x of the comics. */
const PET_LEAP_FRAME = 6, PET_CRASH_FRAME = 4;
const CRASH_MARK = ['X....X', '.X..X.', '..XX..', '..XX..', '.X..X.', 'X....X'];
const CRASH_MARK_ROWS = 2, CRASH_MARK_COLUMNS = 3;
const CLOUD_ART = [['    _', '  _( )_', ' (_____)'], ['     __', '  .-(  )-.', ' (________)']];
/* The easy shapes are dealt more often once the others arrive. */
const SHAPE_ENTRIES = [[[1], 6], [[2], 4], [[1, 1], 3], [[3], 3], [[2, 1], 2], [[1, 2], 2], [[2, 2], 1],
  [[1, 1, 1], 1], [[3, 1], 1], [[1, 3], 1], [[1, 2, 1], 1]];
const SHAPES = SHAPE_ENTRIES.map(e => e[0]);

const P = {PLAIN: 0, HORN: 1, EYE: 2, CRASH: 3, CRATE: 4, GROUND: 5, PEBBLE: 6, CLOUD: 7, FAINT: 8, BOLD: 9, TITLE: 10, PET: 11};
const S = {READY: 0, PLAYING: 1, PAUSED: 2, OVER: 3};

/* ---- std::mt19937, so that a seed deals the same crates as in the shell ---- */
class MT19937 {
  constructor(seed) {
    const mt = this.mt = new Uint32Array(624);
    mt[0] = seed >>> 0;
    for (let k = 1; k < 624; k++) {
      const p = mt[k - 1] ^ (mt[k - 1] >>> 30);
      mt[k] = (Math.imul(1812433253, p) + k) >>> 0;
    }
    this.i = 624;
  }
  next() {
    if (this.i >= 624) {
      const mt = this.mt;
      for (let k = 0; k < 624; k++) {
        const y = (mt[k] & 0x80000000) | (mt[(k + 1) % 624] & 0x7fffffff);
        mt[k] = mt[(k + 397) % 624] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0);
      }
      this.i = 0;
    }
    let y = this.mt[this.i++];
    y ^= y >>> 11;
    y ^= (y << 7) & 0x9d2c5680;
    y ^= (y << 15) & 0xefc60000;
    y ^= y >>> 18;
    return y >>> 0;
  }
  copy() {
    const g = Object.create(MT19937.prototype);
    g.mt = this.mt.slice(); g.i = this.i;
    return g;
  }
}

/* ---- the goat's frames, from assets/goats.json ---- */
const BLANK = {mask: 0, fg: -1, bg: -1};
let PET = null;
function setSprites(run) {
  const entry = new Map();
  for (let k = 0; k < run.keys.length; k++) entry.set(run.keys[k], k);
  const read = rows => rows.map(line => {
    const out = [];
    for (let c = 0; c < run.width; c++) {
      let cell = BLANK;
      if (3 * c + 2 < line.length) {
        const mask = (line.charCodeAt(3 * c) - 63) & 63, fg = entry.has(line[3 * c + 1]) ? entry.get(line[3 * c + 1]) : -1;
        if (mask !== 0 && fg >= 0) cell = {mask, fg, bg: entry.has(line[3 * c + 2]) ? entry.get(line[3 * c + 2]) : -1};
      }
      out.push(cell);
    }
    return out;
  });
  const running = run.running.map(read);
  const cells = [read(run.idle[0]), ...running, running[PET_LEAP_FRAME], read(run.failed[PET_CRASH_FRAME])];
  const rows = cells.map(frame => frame.map(row => row.map(c => c.mask !== 0 ? '#' : ' ').join('')));
  PET = {colors: run.colors, cells, rows, strides: running.length,
    width: Math.max(...rows.flat().map(r => r.length)), height: rows[0].length};
  cache.clear();
}
/* Standing, the strides of the run, jumping and crashed, as goatRows numbers them. */
function poseIndex(pose, stride) {
  return pose === 'standing' ? 0 : pose === 'running' ? 1 + stride % PET.strides : pose === 'jumping' ? 1 + PET.strides : 2 + PET.strides;
}
const goatRows = (pose, stride = 0) => PET.rows[poseIndex(pose, stride)];
const petCells = (pose, stride = 0) => PET.cells[poseIndex(pose, stride)];

const columnOf = position => Math.floor(position + 0.5);
const obstacleWidth = shape => 1 + shape.length * (CRATE_WIDTH - 1);
const obstacleHeight = shape => 2 * Math.max(...shape) + 1;
function obstacleSolid(shape, column, height) {
  for (let stack = 0; stack < shape.length; stack++) {
    const left = stack * (CRATE_WIDTH - 1), right = left + CRATE_WIDTH - 1;
    if (column < left || column > right) continue;
    if (height < 2 * shape[stack]) return true;
    /* The lid is the underscores between the corners. */
    if (height === 2 * shape[stack] && column > left && column < right) return true;
  }
  return false;
}

/* ---- one game, from the first stride to the crash ---- */
class Run {
  constructor(seed, deals) {
    /* A world made by alone() deals nothing and never draws from its generator. */
    this.generator = deals ? new MT19937(seed) : null;
    this.deals = deals;
    this.crashed = false; this.dropping = false; this.jumpBuffer = 0;
    this.frame = 0; this.hundredFrame = -1000000;
    this.lift = 0.0; this.velocity = 0.0; this.speed = START_SPEED; this.distance = 0.0;
    this.dealt = 0; this.obstacles = []; this.clouds = [];
  }
  /** A game whose crates and gaps `seed` deals. */
  static dealt(seed) { const run = new Run(seed, true); run.deal(); return run; }
  /** A world with the one obstacle, `position` columns ahead, at a speed that never changes. */
  static alone(shape, speed, position) {
    const run = new Run(0, false);
    run.speed = speed;
    run.obstacles.push({position, shape, serial: run.dealt++});
    return run;
  }
  copy() {
    const run = Object.assign(Object.create(Run.prototype), this);
    run.generator = this.generator && this.generator.copy();
    run.obstacles = this.obstacles.map(o => ({position: o.position, shape: o.shape, serial: o.serial}));
    run.clouds = this.clouds.map(c => ({position: c.position, row: c.row, kind: c.kind}));
    return run;
  }
  grounded() { return this.lift <= 0.0 && this.velocity === 0.0; }
  score() { return Math.trunc(this.distance * SCORE_PER_COLUMN); }
  framesSinceHundred() { return this.frame - this.hundredFrame; }
  liftRows() { return Math.floor(this.lift + 0.5); }
  pose() { return this.crashed ? 'crashed' : !this.grounded() ? 'jumping' : 'running'; }
  stride() { return Math.trunc(this.distance / 3.0) % PET.strides; }
  uniform() { return (this.generator.next() >>> 5) / 134217728.0; }

  step(controls) {
    if (this.crashed) return;
    ++this.frame;
    if (controls.jump) this.jumpBuffer = JUMP_BUFFER_FRAMES;
    if (this.grounded() && this.jumpBuffer > 0) { this.velocity = JUMP_VELOCITY; this.jumpBuffer = 0; }
    else if (this.jumpBuffer > 0) --this.jumpBuffer;
    if (controls.drop && !this.grounded()) this.dropping = true;
    if (!this.grounded()) {
      this.velocity -= this.dropping ? DROP_GRAVITY : GRAVITY;
      this.lift += this.velocity;
      if (this.lift <= 0.0) { this.lift = 0.0; this.velocity = 0.0; this.dropping = false; }
    }
    const hundreds = Math.trunc(this.score() / 100);
    this.distance += this.speed;
    for (const o of this.obstacles) o.position -= this.speed;
    for (const c of this.clouds) c.position -= this.speed * CLOUD_PARALLAX;
    if (this.deals) this.speed = Math.min(TOP_SPEED, this.speed + ACCELERATION);
    if (Math.trunc(this.score() / 100) !== hundreds) this.hundredFrame = this.frame;
    if (this.collides()) this.crashed = true;
    this.deal();
  }

  collides() {
    const rows = goatRows(this.pose(), this.stride()), lift = this.liftRows(), height = rows.length;
    for (const o of this.obstacles) {
      const left = columnOf(o.position), width = obstacleWidth(o.shape);
      if (left >= PET.width || left + width <= 0) continue;
      const top = obstacleHeight(o.shape);
      for (let row = 0; row < height; row++) {
        const cellHeight = lift + height - 1 - row;
        if (cellHeight >= top) continue;
        const line = rows[row];
        for (let column = 0; column < line.length; column++)
          if (line[column] !== ' ' && obstacleSolid(o.shape, column - left, cellHeight)) return true;
      }
    }
    return false;
  }

  deal() {
    if (!this.deals) return;
    const obs = this.obstacles;
    while (obs.length && obs[0].position + obstacleWidth(obs[0].shape) < -GOAT_COLUMN - 1) obs.shift();
    for (;;) {
      let from = FIRST_POSITION, gap = 0.0;
      if (obs.length) {
        const last = obs[obs.length - 1];
        from = last.position + obstacleWidth(last.shape);
        if (from >= HORIZON) break;
        /* The speed the goat will have when it gets there. */
        const arrival = Math.min(TOP_SPEED, this.speed + ACCELERATION * (from / this.speed));
        const reach = arrival * jumpFrames();
        gap = reach + GAP_MARGIN + this.uniform() * (reach * GAP_SPREAD + GAP_EXTRA);
      }
      /* Only what can be cleared at the speed the goat has now, which it will at least have there. */
      const speeds = clearingSpeeds();
      let total = 0;
      for (let k = 0; k < SHAPES.length; k++) if (speeds[k] > 0.0 && speeds[k] <= this.speed + 1e-9) total += SHAPE_ENTRIES[k][1];
      let pick = total > 0 ? Math.trunc(this.uniform() * total) : 0, chosen = 0;
      for (let k = 0; k < SHAPES.length; k++) {
        if (speeds[k] > 0.0 && speeds[k] <= this.speed + 1e-9) {
          if (pick < SHAPE_ENTRIES[k][1]) { chosen = k; break; }
          pick -= SHAPE_ENTRIES[k][1];
        }
      }
      obs.push({position: from + gap, shape: SHAPES[chosen], serial: this.dealt++});
    }
    const clouds = this.clouds;
    while (clouds.length && clouds[0].position < -GOAT_COLUMN - 16.0) clouds.shift();
    while (!clouds.length || clouds[clouds.length - 1].position < HORIZON) {
      const position = !clouds.length ? 12.0 + 20.0 * this.uniform() : clouds[clouds.length - 1].position + 22.0 + 36.0 * this.uniform();
      const row = Math.trunc(this.uniform() * 4), kind = Math.trunc(this.uniform() * CLOUD_ART.length);
      clouds.push({position, row, kind});
    }
  }
}

/** Whether a jump `wait` frames from now clears the obstacle `serial`: the goat lands with it behind and
    without having touched anything. */
function jumpClears(run, wait, serial) {
  const trial = run.copy(), idle = {jump: false, drop: false};
  for (let frame = 0; frame < wait; frame++) { trial.step(idle); if (trial.crashed) return false; }
  trial.step({jump: true, drop: false});
  while (!trial.crashed && !trial.grounded()) trial.step(idle);
  if (trial.crashed) return false;
  for (const o of trial.obstacles) if (o.serial === serial && o.position + obstacleWidth(o.shape) > 0.0) return false;
  return true;
}

const cache = new Map();
function measured(key, f) { if (!cache.has(key)) cache.set(key, f()); return cache.get(key); }
/** The largest liftRows() a jump reaches, and the frames from a jump to the landing. */
function jumpShape() {
  return measured('jump', () => {
    const run = Run.alone([1], START_SPEED, 1000.0);
    run.step({jump: true, drop: false});
    let highest = 0, frames = 1;
    while (!run.grounded()) { highest = Math.max(highest, run.liftRows()); run.step({jump: false, drop: false}); ++frames; }
    return {highest, frames};
  });
}
const highestLift = () => jumpShape().highest;
const jumpFrames = () => jumpShape().frames;

/** How many consecutive frames, from the first that works, a jump clears the only obstacle of `run` from. */
function clearingFrames(run) {
  const o = run.obstacles[0], latest = Math.trunc(o.position / run.speed) + 2;
  let frames = 0;
  for (let wait = 0; wait <= latest; wait++) {
    if (jumpClears(run, wait, o.serial)) ++frames;
    else if (frames > 0) break;
  }
  return frames;
}
/** The lowest speed at which a jump clears `shape` from a window of at least three frames, whatever the
    fraction of a column the crates arrive at; 0 when no speed up to the top one gives that. */
function measureClearingSpeed(shape) {
  for (let step = 0; ; step++) {
    const speed = 0.5 + 0.05 * step;
    if (speed > TOP_SPEED + 1e-9) return 0.0;
    let narrowest = -1;
    for (const phase of [0.0, 0.25, 0.5, 0.75]) {
      const frames = clearingFrames(Run.alone(shape, speed, 40.0 + phase));
      narrowest = narrowest < 0 ? frames : Math.min(narrowest, frames);
    }
    if (narrowest >= CLEARING_WINDOW) return speed;
  }
}
const clearingSpeeds = () => measured('speeds', () => SHAPES.map(measureClearingSpeed));

/** Plays for the demo: jumps in the middle of the frames a jump clears the crates ahead from. */
class Autopilot {
  constructor() { this.waited = 0; }
  jumps(run) {
    if (run.crashed || !run.grounded()) { this.waited = 0; return false; }
    /* The obstacle that would stop a goat that stays on the ground. */
    const horizonFrames = 2 * jumpFrames();
    let serial = -1;
    for (const o of run.obstacles) if (o.position + obstacleWidth(o.shape) > 0.0) { serial = o.serial; break; }
    const idle = run.copy();
    let threatened = false;
    for (let frame = 0; frame < horizonFrames && !threatened; frame++) { idle.step({jump: false, drop: false}); threatened = idle.crashed; }
    if (!threatened || serial < 0) { this.waited = 0; return false; }
    /* The frames from now a jump clears it from. */
    let first = -1, last = -1;
    for (let wait = 0; wait < horizonFrames; wait++) {
      if (jumpClears(run, wait, serial)) { if (first < 0) first = wait; last = wait; }
      else if (first >= 0) break;
    }
    /* Too early: wait.  Too late: jump all the same. */
    if (first !== 0) { this.waited = 0; return first < 0; }
    /* Halfway through the frames that work. */
    if (this.waited >= last) { this.waited = 0; return true; }
    ++this.waited;
    return false;
  }
}

/* ---- the frame, as drawScene paints it ---- */
class Grid {
  constructor(rows, columns) {
    this.rows = rows; this.columns = columns;
    const n = rows * columns;
    this.glyph = new Array(n).fill(' '); this.paint = new Uint8Array(n);
    this.mask = new Uint8Array(n); this.fg = new Int16Array(n).fill(-1); this.bg = new Int16Array(n).fill(-1);
  }
  inside(row, column) { return row >= 0 && row < this.rows && column >= 0 && column < this.columns; }
  put(row, column, glyph, paint) {
    if (!this.inside(row, column)) return;
    const k = row * this.columns + column;
    this.glyph[k] = glyph; this.paint[k] = paint; this.mask[k] = 0; this.fg[k] = -1; this.bg[k] = -1;
  }
  putPet(row, column, cell) {
    this.put(row, column, '#', P.PET);
    if (this.inside(row, column)) { const k = row * this.columns + column; this.mask[k] = cell.mask; this.fg[k] = cell.fg; this.bg[k] = cell.bg; }
  }
  putSextant(row, column, mask, paint) {
    this.put(row, column, 'x', paint);
    if (this.inside(row, column)) this.mask[row * this.columns + column] = mask;
  }
  text(row, column, text, paint) { for (let k = 0; k < text.length; k++) this.put(row, column + k, text[k], paint); }
  line(row) { return this.glyph.slice(row * this.columns, (row + 1) * this.columns).join('').replace(/ +$/, ''); }
}

const minimumColumns = () => NARROWEST_FIELD + 2 * FIELD_MARGIN;
/* The rows of the sky: every height the goat's horns reach in a jump. */
const skyRows = () => highestLift() + PET.height - 1;
const minimumRows = () => 1 + skyRows() + 1 + 1 + 1;
/* Score, sky, ground, pebbles and hints, with a blank row after the score and before the hints when there
   is room. */
function layoutFor(rows, columns) {
  const L = {fits: false, left: 0, width: 0, scoreRow: 0, skyTop: 0, groundRow: 0, hintRow: 0};
  const compact = 1 + skyRows() + 1 + 1 + 1, roomy = compact + 2;
  if (columns < minimumColumns() || rows < compact) return L;
  const block = rows >= roomy ? roomy : compact, top = Math.trunc((rows - block) / 2);
  L.fits = true;
  L.width = Math.min(columns - 2 * FIELD_MARGIN, WIDEST_FIELD);
  L.left = Math.trunc((columns - L.width) / 2);
  L.scoreRow = top;
  L.skyTop = top + (block === roomy ? 2 : 1);
  L.groundRow = L.skyTop + skyRows();
  L.hintRow = top + block - 1;
  return L;
}
/** The glyph of a pebble under the ground, the same wherever it is seen from. */
function pebbleAt(column) {
  let hash = Math.imul(column, 2654435761) >>> 0;
  hash = (hash ^ (hash >>> 15)) >>> 0;
  hash = Math.imul(hash, 2246822519) >>> 0;
  hash = (hash ^ (hash >>> 13)) >>> 0;
  return hash % 11 === 0 ? ".,'`-."[(hash >>> 8) % 6] : ' ';
}
const digits = value => String(Math.min(value, 99999)).padStart(5, '0');
function crashMarkCell(row, column) {
  let mask = 0;
  for (let pr = 0; pr < 3; pr++) for (let px = 0; px < 2; px++) if (CRASH_MARK[3 * row + pr][2 * column + px] === 'X') mask |= 1 << (2 * pr + px);
  return mask;
}
const lastSolid = row => row.replace(/ +$/, '').length - 1;

/** Where drawScene puts the goat: its top row and left column in the grid, its pose and its stride. */
function goatAt(scene, grid) {
  const L = layoutFor(grid.rows, grid.columns), run = scene.run;
  return {row: L.groundRow - run.liftRows() - (PET.height - 1), column: L.left + GOAT_COLUMN,
    pose: scene.screen === S.READY ? 'standing' : run.pose(), stride: run.stride()};
}

/* The words of the shell, and those of the page. */
const SHELL_WORDS = {
  run: 'press space to run', play: ['space or up: jump    down: drop    p: pause    q: back to CAPRA', 'space: jump    q: leave'],
  demo: ['the goat plays by itself    any key: back to CAPRA', 'any key: leave'], goOn: 'p or space to go on',
  paused: ['p: go on    q: back to CAPRA', 'q: leave'], over: ['space: run again    q: back to CAPRA', 'q: leave']
};
const PAGE_WORDS = {
  run: 'press space, or tap, to run', play: ['space or up: jump    down: drop    p: pause', 'space or tap: jump'],
  demo: ['the goat plays by itself    any key or a tap: stop', 'tap: stop'], goOn: 'p or space to go on',
  paused: ['p or space: go on', 'tap: go on'], over: ['space or tap: run again', 'tap: run again']
};
/* on a touch screen there is no key to press */
const TOUCH_WORDS = {
  run: 'tap to run', play: ['tap: jump', 'tap: jump'], demo: ['the goat plays by itself    tap: stop', 'tap: stop'],
  goOn: 'tap to go on', paused: ['tap: go on', 'tap: go on'], over: ['tap: run again', 'tap: run again']
};

/** Paints the scene over a blank grid, centered in it; without capretto's cells when `goat` is false, for a
    page that draws its own goat there (the x of the crash stays). */
function drawScene(scene, grid, words = PAGE_WORDS, goat = true) {
  const run = scene.run, L = layoutFor(grid.rows, grid.columns);
  if (!L.fits) {
    const row = Math.trunc(grid.rows / 2) - 1, lines = ['The goat needs a larger field.'];
    lines.forEach((t, k) => grid.text(row + k, Math.max(0, Math.trunc((grid.columns - t.length) / 2)), t, P.BOLD));
    return;
  }
  const inField = column => column >= L.left && column < L.left + L.width;
  const centered = (row, text, paint) => {
    const padded = '  ' + text + '  ';
    if (padded.length > L.width) return;
    grid.text(row, L.left + Math.trunc((L.width - padded.length) / 2), padded, paint);
  };
  const hint = ([wide, narrow]) => centered(L.hintRow, wide.length <= L.width ? wide : narrow, P.FAINT);
  const origin = L.left + GOAT_COLUMN;

  for (const cloud of run.clouds) {
    const left = origin + columnOf(cloud.position);
    for (let row = 0; row < 3; row++) {
      const art = CLOUD_ART[cloud.kind][row];
      for (let column = 0; column < art.length; column++)
        if (art[column] !== ' ' && inField(left + column)) grid.put(L.skyTop + cloud.row + row, left + column, art[column], P.CLOUD);
    }
  }

  /* The score, blinking for a second each time it passes a hundred. */
  const since = run.framesSinceHundred();
  const blink = scene.screen === S.PLAYING && since < 30 && Math.trunc(since / 4) % 2 === 1;
  const score = digits(run.score()), best = 'HI ' + digits(Math.max(scene.best, run.score()));
  const scoreColumn = L.left + L.width - score.length;
  if (!blink) grid.text(L.scoreRow, scoreColumn, score, P.BOLD);
  grid.text(L.scoreRow, scoreColumn - 2 - best.length, best, P.FAINT);
  if (scene.demo) grid.text(L.scoreRow, L.left, 'demo', P.FAINT);

  const groundOrigin = Math.floor(run.distance);
  for (let column = L.left; column < L.left + L.width; column++) {
    grid.put(L.groundRow, column, '_', P.GROUND);
    const pebble = pebbleAt(groundOrigin + column - origin);
    if (pebble !== ' ') grid.put(L.groundRow + 1, column, pebble, P.PEBBLE);
  }

  for (const o of run.obstacles) {
    const left = origin + columnOf(o.position);
    o.shape.forEach((stack, k) => {
      const stackLeft = left + k * (CRATE_WIDTH - 1);
      for (let height = 0; height <= 2 * stack; height++) {
        const row = height === 2 * stack ? CRATE_LID : height % 2 === 0 ? CRATE_BOTTOM : CRATE_TOP;
        for (let column = 0; column < CRATE_WIDTH; column++)
          if (row[column] !== ' ' && inField(stackLeft + column)) grid.put(L.groundRow - height, stackLeft + column, row[column], P.CRATE);
      }
    });
  }

  /* What is behind capretto shows in its blank cells only. */
  const pose = scene.screen === S.READY ? 'standing' : run.pose();
  const goatTop = L.groundRow - run.liftRows() - (PET.height - 1);
  const cells = petCells(pose, run.stride());
  if (goat) cells.forEach((row, r) => row.forEach((cell, c) => { if (cell.mask !== 0 && inField(origin + c)) grid.putPet(goatTop + r, origin + c, cell); }));
  if (pose === 'crashed') {
    /* The x of the comics, at the top right of the head. */
    const rows = goatRows(pose);
    let top = 0;
    while (top + 1 < rows.length && lastSolid(rows[top]) < 0) ++top;
    let right = lastSolid(rows[top]);
    if (top + 1 < rows.length && lastSolid(rows[top + 1]) >= 0) right = Math.max(right, lastSolid(rows[top + 1]));
    const markTop = Math.max(L.skyTop, goatTop + top - (CRASH_MARK_ROWS - 1));
    for (let row = 0; row < CRASH_MARK_ROWS; row++)
      for (let column = 0; column < CRASH_MARK_COLUMNS; column++)
        if (inField(origin + right + 1 + column)) grid.putSextant(markTop + row, origin + right + 1 + column, crashMarkCell(row, column), P.CRASH);
  }
  if (scene.screen === S.PLAYING && since < 30) grid.text(goatTop, origin + PET.width, 'Beeeh!', P.BOLD);

  const messageRow = L.skyTop + 5;
  switch (scene.screen) {
    case S.READY:
      centered(messageRow, 'G O - G O A T', P.TITLE);
      centered(messageRow + 2, words.run, P.PLAIN);
      hint(words.play);
      break;
    case S.PLAYING:
      hint(scene.demo ? words.demo : words.play);
      break;
    case S.PAUSED:
      centered(messageRow, 'P A U S E D', P.TITLE);
      centered(messageRow + 2, words.goOn, P.PLAIN);
      hint(words.paused);
      break;
    case S.OVER:
      centered(messageRow, 'G A M E   O V E R', P.TITLE);
      centered(messageRow + 2, scene.newBest ? 'Beeeh! A new record: ' + digits(run.score()) : 'Beeeh!', P.PLAIN);
      hint(words.over);
      break;
  }
}

/* ---- the page: keys in, frames out, thirty times a second ---- */
const INKS = [['#f4ecdd', 400], ['#dcae4a', 400], ['#f4ecdd', 600], ['#ec7a66', 600], ['#dcae4a', 400], ['#8db07a', 400],
  ['rgba(141,176,122,.6)', 400], ['rgba(244,236,221,.42)', 400], ['rgba(244,236,221,.55)', 400], ['#f4ecdd', 600], ['#9fc6e8', 600]];
const ROWS = 23;

/** The game in `canvas`.  With `options.sheet`, the sprite sheet of assets/goat.webp loaded, the goat is the
    sheet's, drawn where the terminal's goat would be (sprites.run.sheet, from art/make_pet_sprites.py): the
    game still runs on the terminal goat's cells, so it jumps and crashes as in the shell. */
function mount(canvas, sprites, options = {}) {
  setSprites(sprites.run);
  const sheet = options.sheet && sprites.run.sheet ? options.sheet : null, place = sprites.run.sheet;
  const ctx = canvas.getContext('2d'), touch = matchMedia('(pointer: coarse)');
  const store = (() => { try { return window.localStorage; } catch (e) { return null; } })();
  let best = 0;
  try { best = Math.max(0, parseInt(store && store.getItem('capra.go-goat.best'), 10) || 0); } catch (e) { best = 0; }
  const seed = () => crypto.getRandomValues(new Uint32Array(1))[0];
  let run = Run.dealt(seed()), pilot = new Autopilot(), overFrames = 0;
  const scene = {run, screen: S.READY, best, newBest: false, demo: false};
  const fresh = () => ({jump: false, drop: false, pause: false, any: false});
  let keys = fresh(), next = 0, raf = 0, inView = false, columns = 0, cw = 8, ch = 16, dpr = 1;

  function toReady() {
    run = Run.dealt(seed()); pilot = new Autopilot();
    Object.assign(scene, {run, screen: S.READY, best, newBest: false, demo: false});
    notify();
  }
  function notify() { if (options.change) options.change({screen: scene.screen, demo: scene.demo, best}); }

  function tick() {
    if (scene.demo && keys.any) { toReady(); keys = fresh(); return; }
    const controls = {jump: false, drop: keys.drop};
    const before = scene.screen;
    switch (scene.screen) {
      case S.READY:
        if (keys.jump) { scene.screen = S.PLAYING; controls.jump = true; run.step(controls); }
        break;
      case S.PLAYING:
        if (keys.pause && !scene.demo) { scene.screen = S.PAUSED; break; }
        controls.jump = scene.demo ? pilot.jumps(run) : keys.jump;
        run.step(controls);
        if (run.crashed) {
          scene.newBest = run.score() > best;
          best = Math.max(best, run.score());
          try { if (store && !scene.demo) store.setItem('capra.go-goat.best', String(best)); } catch (e) { /* private mode */ }
          scene.screen = S.OVER; overFrames = 0;
        }
        break;
      case S.PAUSED:
        if (keys.pause || keys.jump) scene.screen = S.PLAYING;
        break;
      case S.OVER:
        ++overFrames;
        /* After a crash, keys are ignored for half a second: a jump pressed a moment too late does not
           start the next game.  The demo goat does not crash, but should it, it runs again. */
        if ((scene.demo && overFrames > 2 * FPS) || (!scene.demo && overFrames > FPS / 2 && keys.jump)) {
          run = Run.dealt(seed()); pilot = new Autopilot();
          Object.assign(scene, {run, best, newBest: false, screen: S.PLAYING});
          controls.jump = !scene.demo;
          run.step(controls);
        }
        break;
    }
    keys = fresh();
    if (scene.screen !== before) notify();
  }

  function size() {
    const W = canvas.parentElement.clientWidth;
    dpr = window.devicePixelRatio || 1;
    columns = Math.max(minimumColumns(), Math.min(WIDEST_FIELD + 2 * FIELD_MARGIN, Math.floor(W / 7.5)));
    /* cells as tall as GNOME Terminal's, for which the goat's frames were drawn */
    cw = W / columns; ch = (place ? place.aspect : 2.2) * cw;
    canvas.style.height = Math.round(ROWS * ch) + 'px';
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(ROWS * ch * dpr);
    draw();
  }

  function draw() {
    const grid = new Grid(ROWS, columns);
    drawScene(scene, grid, touch.matches ? TOUCH_WORDS : PAGE_WORDS, !sheet);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const X = i => Math.round(i * cw / 2 * dpr), Y = j => Math.round(j * ch / 3 * dpr);
    const fs = ch * 0.74 * dpr;
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    let font = '';
    /* the glyphs, then the sheet's goat where the terminal's would be, then the x of the crash */
    const cells = pass => {
      for (let r = 0; r < grid.rows; r++) for (let c = 0; c < grid.columns; c++) {
        const k = r * grid.columns + c, glyph = grid.glyph[k], paint = grid.paint[k], mask = grid.mask[k];
        if (glyph === ' ' || (pass === 2) !== (paint !== P.PET && mask !== 0)) continue;
        if (paint === P.PET || mask) {
          const on = paint === P.PET ? PET.colors[grid.fg[k]] : INKS[paint][0];
          const off = paint === P.PET && grid.bg[k] >= 0 && mask !== 63 ? PET.colors[grid.bg[k]] : null;
          for (let b = 0; b < 6; b++) {
            const colour = (mask >> b) & 1 ? on : off;
            if (!colour) continue;
            const x0 = X(2 * c + (b & 1)), y0 = Y(3 * r + (b >> 1));
            ctx.fillStyle = colour;
            ctx.fillRect(x0, y0, X(2 * c + (b & 1) + 1) - x0, Y(3 * r + (b >> 1) + 1) - y0);
          }
          continue;
        }
        const [colour, weight] = INKS[paint], f = `${weight} ${fs.toFixed(1)}px "IBM Plex Mono", ui-monospace, monospace`;
        if (f !== font) { ctx.font = f; font = f; }
        ctx.fillStyle = colour;
        ctx.fillText(glyph, (c + .5) * cw * dpr, (r + .78) * ch * dpr);
      }
    };
    cells(1);
    if (sheet) {
      const g = goatAt(scene, grid), anim = g.pose === 'standing' ? 'idle' : g.pose === 'crashed' ? 'failed' : 'running';
      const [row, width] = place[anim];
      const col = g.pose === 'standing' ? 0 : g.pose === 'crashed' ? PET_CRASH_FRAME : g.pose === 'jumping' ? PET_LEAP_FRAME : g.stride;
      const [b0, b1, b2, b3] = place.box, [w0, h0] = place.cell;
      /* the box of the sheet's cell is what make_pet_sprites.py shrank to `width` x pixelRows sextant pixels,
         one pixel in from the frame's top and left edges, less the columns it cut */
      const dh = place.pixelRows * ch / 3 * dpr, sy = dh / (b3 - b1);
      /* Lowered so that the lowest hoof of the animation stands on the line of underscores, which the font
         draws below the baseline: in the terminal the hooves take the ground row's cells instead.  The game
         is not moved, only the drawing, by less than half a row. */
      ctx.font = `400 ${fs.toFixed(1)}px "IBM Plex Mono", ui-monospace, monospace`; font = ctx.font;
      const bar = ctx.measureText('_'), base = (g.row + PET.height - 1 + scene.run.liftRows() + .78) * ch * dpr;
      const ground = base - bar.actualBoundingBoxAscent + (bar.actualBoundingBoxAscent + bar.actualBoundingBoxDescent) / 2;
      const top = (3 * (g.row + scene.run.liftRows()) + 1) * ch / 3 * dpr, drop = ground - (top + (place.feet[anim] - b1) * sy);
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(sheet, col * w0 + b0, row * h0 + b1, b2 - b0, b3 - b1,
        (2 * g.column + 1 - place.left) * cw / 2 * dpr, (3 * g.row + 1) * ch / 3 * dpr + Math.max(0, drop), width * cw / 2 * dpr, dh);
    }
    cells(2);
  }

  function frame(now) {
    raf = 0;
    if (!inView || document.hidden) return;
    if (!next || now - next > 10 * 1000 / FPS) next = now;
    let stepped = false;
    while (now >= next) { tick(); next += 1000 / FPS; stepped = true; if (now - next > 1000 / FPS) next = now; }
    if (stepped) draw();
    raf = requestAnimationFrame(frame);
  }
  function wake() { if (!raf && inView && !document.hidden) { next = 0; raf = requestAnimationFrame(frame); } }
  function pauseIfPlaying() { if (scene.screen === S.PLAYING && !scene.demo) { scene.screen = S.PAUSED; draw(); notify(); } }

  /* Keys go to the game when it has the focus, or when nothing else has it and the field is in view. */
  const armed = () => document.activeElement === canvas || ((!document.activeElement || document.activeElement === document.body) && inView);
  document.addEventListener('keydown', ev => {
    if (!armed() || ev.ctrlKey || ev.metaKey || ev.altKey || ev.key === 'Tab' || ev.key === 'Shift') return;
    const k = ev.key;
    let used = true;
    if (k === ' ' || k === 'ArrowUp' || k === 'w' || k === 'W' || k === 'k' || k === 'Enter') keys.jump = true;
    else if (k === 'ArrowDown' || k === 's' || k === 'S' || k === 'j') keys.drop = true;
    else if (k === 'p' || k === 'P' || k === 'Escape') keys.pause = true;
    else used = scene.demo;
    keys.any = true;
    if (used) ev.preventDefault();
    wake();
  });
  canvas.addEventListener('pointerdown', ev => {
    ev.preventDefault();
    canvas.focus({preventScroll: true});
    keys.jump = true; keys.any = true;
    wake();
  });
  canvas.addEventListener('blur', () => pauseIfPlaying());
  document.addEventListener('visibilitychange', () => { if (document.hidden) pauseIfPlaying(); else wake(); });
  new IntersectionObserver(es => {
    inView = es[es.length - 1].intersectionRatio >= 0.5;
    if (inView) wake(); else pauseIfPlaying();
  }, {threshold: [0, 0.5, 1]}).observe(canvas);
  new ResizeObserver(size).observe(canvas.parentElement);
  if (document.fonts) document.fonts.load('400 12px "IBM Plex Mono"').then(draw, () => {});
  size();
  notify();

  return {
    play() { canvas.focus({preventScroll: true}); if (scene.demo) toReady(); keys.jump = true; wake(); },
    demo() {
      run = Run.dealt(seed()); pilot = new Autopilot();
      Object.assign(scene, {run, screen: S.PLAYING, best, newBest: false, demo: true});
      notify(); wake();
    },
    stop() { if (scene.demo) { toReady(); draw(); } }
  };
}

const GoGoat = {FPS, P, S, MT19937, Run, Autopilot, Grid, jumpClears, clearingSpeeds, highestLift, jumpFrames,
  setSprites, drawScene, layoutFor, minimumRows, SHELL_WORDS, PAGE_WORDS, mount};
if (typeof module !== 'undefined' && module.exports) module.exports = GoGoat;
else global.GoGoat = GoGoat;
})(typeof window !== 'undefined' ? window : globalThis);
