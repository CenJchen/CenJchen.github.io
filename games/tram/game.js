/* ============================================================
   为了偷电车 · STEAL THE TRAM
   俯视角自动射击 · 生存 Roguelike
   —— 二维无限地图 / 相机跟随 / 分块生成 / 对象池 ——
   ============================================================ */
(() => {
  "use strict";

  /* ── DOM ─────────────────────────────────────────────── */
  const cv = document.getElementById("cv");
  const ctx = cv.getContext("2d", { alpha: false });
  const $ = (id) => document.getElementById(id);
  const stage = $("stage");

  const el = {
    hpFill: $("hpFill"), hpText: $("hpText"), lvlText: $("lvlText"),
    timer: $("timer"), timerHint: $("timerHint"),
    score: $("scoreText"), xpFill: $("xpFill"),
    cards: $("cards"), toast: $("toast"),
    tutorial: $("tutorial"), tutorial2: $("tutorial2"),
    upgrade: $("upgrade"), pause: $("pause"), result: $("result"),
    rScore: $("rScore"), rTime: $("rTime"), rKills: $("rKills"), rLevel: $("rLevel"),
    rNote: $("rNote"), resultKicker: $("resultKicker"), resultTitle: $("resultTitle"),
    coord: $("coord"),
  };

  const isTouch = matchMedia("(pointer: coarse)").matches;
  if (isTouch) stage.classList.add("is-touch");

  /* ── 基础工具 ────────────────────────────────────────── */
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const rand = (a, b) => a + Math.random() * (b - a);

  function hash2(cx, cy) {
    let h = (cx | 0) * 374761393 + (cy | 0) * 668265263;
    h = (h ^ (h >> 13)) * 1274126177;
    return (h ^ (h >> 16)) >>> 0;
  }

  function mulberry32(a) {
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* ── 画布 ────────────────────────────────────────────── */
  let W = 0, H = 0, DPR = 1;
  let skyGrad = null, vignette = null;
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const rain = [];
  for (let i = 0; i < 110; i++) rain.push({ x: Math.random(), y: Math.random(), len: rand(8, 22), speed: rand(0.38, 0.8), a: rand(0.08, 0.26) });

  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    cv.width = Math.round(W * DPR);
    cv.height = Math.round(H * DPR);
    cv.style.width = W + "px";
    cv.style.height = H + "px";
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);

    skyGrad = ctx.createRadialGradient(W * 0.5, H * 0.4, 0, W * 0.5, H * 0.45, Math.max(W, H) * 0.9);
    skyGrad.addColorStop(0, "#23363d");
    skyGrad.addColorStop(0.55, "#17282e");
    skyGrad.addColorStop(1, "#0c171e");

    vignette = ctx.createRadialGradient(W * 0.5, H * 0.5, Math.min(W, H) * 0.3, W * 0.5, H * 0.5, Math.max(W, H) * 0.72);
    vignette.addColorStop(0, "rgba(0,0,0,0)");
    vignette.addColorStop(1, "rgba(12,5,2,.5)");
  }

  /* ── 配置 ────────────────────────────────────────────── */
  const CFG = {
    total: 180,
    bossAt: 150,
    maxEnemies: 82,
    playerR: 15,
    CHUNK: 512,
    RENDER_R: 3,          // 相机周围保留 7×7 个区块
    EDGE_MARGIN: 90,
  };

  const STREET = { BLOCK: 1024, ROAD: 200, CURB: 26, LANE: 5 };

  const COL = {
    ground: "#2b1b11",
    grid: "rgba(255,205,160,.075)",
    player: "#c9f2ff",
    playerCore: "#eafcff",
    bullet: "#ffd18a",
    gem: "#ffe08a",
  };

  /* ── 世界状态 ────────────────────────────────────────── */
  let state = "tutorial";
  let time = 0;
  let kills = 0;
  let score = 0;
  let level = 1;
  let xp = 0;
  let xpNeed = 6;
  let pendingLevels = 0;
  let bossSpawned = false;
  let shake = 0;
  let spawnTimer = 0;
  let hitStop = 0;
  let hurtFlash = 0;
  const rings = [];
  let badSpawns = 0; // 在可视范围内刷出来的敌人（应为 0）

  const cam = { x: 0, y: 0 };
  const chunks = new Map();

  /* ── 对象池 ──────────────────────────────────────────── */
  class Pool {
    constructor(factory, reset) {
      this.factory = factory;
      this.reset = reset || null;
      this.free = [];
      this.active = [];
    }
    spawn() {
      const o = this.free.pop() || this.factory();
      if (this.reset) this.reset(o);
      this.active.push(o);
      return o;
    }
    release(i) {
      const a = this.active;
      const o = a[i];
      a[i] = a[a.length - 1];
      a.pop();
      this.free.push(o);
    }
    clear() {
      for (const o of this.active) this.free.push(o);
      this.active.length = 0;
    }
    get size() { return this.active.length; }
    get pooled() { return this.free.length; }
  }

  const pools = {
    bullet: new Pool(() => ({})),
    ebullet: new Pool(() => ({})),
    enemy: new Pool(() => ({})),
    gem: new Pool(() => ({})),
    num: new Pool(() => ({})),
    part: new Pool(() => ({})),
  };

  const bullets = pools.bullet.active;
  const ebullets = pools.ebullet.active;
  const enemies = pools.enemy.active;
  const gems = pools.gem.active;
  const nums = pools.num.active;
  const parts = pools.part.active;

  /* ── 玩家 ────────────────────────────────────────────── */
  const player = {
    x: 0, y: 0, r: CFG.playerR,
    mvx: 0, mvy: 0,
    speed: 215,
    hp: 100, maxHp: 100,
    damage: 12,
    fireInterval: 0.55, fireTimer: 0,
    bulletSpeed: 560,
    bulletCount: 1,
    pierce: 0,
    bounce: 0,
    crit: 0.05,
    critMult: 2,
    pickup: 190,
    aoe: 0,
    regen: 0,
    invuln: 0,
    hurt: 0,
    aim: -Math.PI / 2,
    trail: [],
    walkPhase: 0,
    recoil: 0,
    breath: 0,
    dash: 0,
    dashCd: 0,
    dashId: 0,
    stepT: 0,
    bodyAng: -Math.PI / 2,
  };

  /* ── 输入 ────────────────────────────────────────────── */
  const keys = new Set();
  const stick = { x: 0, y: 0, active: false };
  const mouse = { x: 0, y: 0, t: 0, has: false };

  const stickEl = $("stick");
  const knobEl = $("stickKnob");
  let stickId = null, stickCX = 0, stickCY = 0, stickR = 1;
  let dashRequested = false;
  const DASH_CD = 1.25;

  function onStickMove(e) {
    let dx = e.clientX - stickCX;
    let dy = e.clientY - stickCY;
    const d = Math.hypot(dx, dy) || 1;
    const k = Math.min(d, stickR) / d;
    dx *= k; dy *= k;
    knobEl.style.transform = `translate(${dx}px, ${dy}px)`;
    const dead = 0.18;
    const nx = dx / stickR, ny = dy / stickR;
    const m = Math.hypot(nx, ny);
    if (m < dead) { stick.x = 0; stick.y = 0; }
    else {
      const s = (m - dead) / (1 - dead);
      stick.x = (nx / m) * s;
      stick.y = (ny / m) * s;
    }
    stick.active = true;
  }

  if (stickEl) {
    stickEl.addEventListener("pointerdown", (e) => {
      const r = stickEl.getBoundingClientRect();
      stickCX = r.left + r.width / 2;
      stickCY = r.top + r.height / 2;
      stickR = r.width * 0.42;
      stickId = e.pointerId;
      stickEl.setPointerCapture(e.pointerId);
      onStickMove(e);
    });
    stickEl.addEventListener("pointermove", (e) => {
      if (e.pointerId !== stickId) return;
      onStickMove(e);
    });
    const end = (e) => {
      if (e.pointerId !== stickId) return;
      stickId = null;
      stick.x = 0; stick.y = 0; stick.active = false;
      knobEl.style.transform = "translate(0px, 0px)";
    };
    stickEl.addEventListener("pointerup", end);
    stickEl.addEventListener("pointercancel", end);
  }

  addEventListener("keydown", (e) => {
    const k = e.key.toLowerCase();
    if (["arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(k)) e.preventDefault();
    keys.add(k);
    if (k === " " || k === "escape") { togglePause(); return; }
    if (k === "shift" && !e.repeat && state === "playing") dashRequested = true;
    if (k === "r" && state === "over") { restart(); return; }
    if (state === "upgrade" && ["1", "2", "3"].includes(k)) chooseUpgrade(Number(k) - 1);
  });
  addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));
  addEventListener("blur", () => { keys.clear(); stick.x = 0; stick.y = 0; });

  cv.addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch") return;
    mouse.x = e.clientX; mouse.y = e.clientY;
    mouse.t = 1.6; mouse.has = true;
  });

  /* ── 升级池 ──────────────────────────────────────────── */
  const UPGRADES = [
    { id: "rate", name: "连射", desc: "射击间隔 -12%", max: 8, lvl: 0, apply() { player.fireInterval = Math.max(0.075, player.fireInterval * 0.88); } },
    { id: "count", name: "多发", desc: "每次多打 1 发", max: 4, lvl: 0, apply() { player.bulletCount += 1; } },
    { id: "pierce", name: "穿透", desc: "子弹多穿 1 个敌人", max: 3, lvl: 0, apply() { player.pierce += 1; } },
    { id: "bounce", name: "弹射", desc: "命中后弹向另一个敌人", max: 3, lvl: 0, apply() { player.bounce += 1; } },
    { id: "crit", name: "暴击率", desc: "暴击率 +7%", max: 8, lvl: 0, apply() { player.crit += 0.07; } },
    { id: "critdmg", name: "暴击伤害", desc: "暴击伤害 +35%", max: 5, lvl: 0, apply() { player.critMult += 0.35; } },
    { id: "dmg", name: "弹药", desc: "伤害 +15%", max: 8, lvl: 0, apply() { player.damage *= 1.15; } },
    { id: "speed", name: "轻装", desc: "移速 +10%", max: 5, lvl: 0, apply() { player.speed *= 1.1; } },
    { id: "hp", name: "体魄", desc: "生命上限 +20 并回复 20", max: 6, lvl: 0, apply() { player.maxHp += 20; player.hp = Math.min(player.maxHp, player.hp + 20); } },
    { id: "heal", name: "热汤", desc: "立刻回复 45% 生命", max: 99, lvl: 0, apply() { player.hp = Math.min(player.maxHp, player.hp + player.maxHp * 0.45); } },
    { id: "aoe", name: "爆燃", desc: "命中时产生范围爆炸", max: 4, lvl: 0, apply() { player.aoe += 24; } },
    { id: "pickup", name: "磁力", desc: "拾取范围 +35%", max: 4, lvl: 0, apply() { player.pickup *= 1.35; } },
    { id: "regen", name: "余温", desc: "每秒回复 0.6 生命", max: 5, lvl: 0, apply() { player.regen += 0.6; } },
    { id: "bspeed", name: "弹速", desc: "子弹速度 +15%", max: 4, lvl: 0, apply() { player.bulletSpeed *= 1.15; } },
  ];

  /* ── 敌人模板 ────────────────────────────────────────── */
  const TYPES = {
    grunt: { hp: 14, speed: 64, r: 12, dmg: 9, xp: 1, color: "#ff8a5c", shape: "tri", score: 10 },
    fast: { hp: 9, speed: 122, r: 10, dmg: 7, xp: 1, color: "#ffcf6a", shape: "diamond", score: 12 },
    ranged: { hp: 22, speed: 42, r: 13, dmg: 8, xp: 2, color: "#cfa0ff", shape: "hex", shoot: 2.1, score: 20 },
    elite: { hp: 78, speed: 50, r: 22, dmg: 16, xp: 5, color: "#ff6b8a", shape: "big", score: 60 },
    boss: { hp: 1200, speed: 36, r: 46, dmg: 24, xp: 25, color: "#ff5a72", shape: "boss", score: 600 },
  };

  /* ── 分块生成 ────────────────────────────────────────── */
  function makeDecor(rng, px, py) {
    const t = rng();
    if (t < 0.24) {
      return { type: "tree", x: px, y: py, r: 16 + rng() * 14, seed: rng() * 9 };
    }
    if (t < 0.40) {
      return { type: "bench", x: px, y: py, w: 40 + rng() * 26, rot: rng() < 0.5 ? 0 : Math.PI / 2 };
    }
    if (t < 0.54) {
      return { type: "planter", x: px, y: py, w: 34 + rng() * 18, h: 22 + rng() * 10 };
    }
    if (t < 0.68) {
      return { type: "bin", x: px, y: py, r: 8 + rng() * 4 };
    }
    if (t < 0.82) {
      return { type: "hydrant", x: px, y: py };
    }
    return { type: "cone", x: px, y: py, seed: rng() * 9 };
  }

  function getChunk(cx, cy) {
    const key = cx + "," + cy;
    let c = chunks.get(key);
    if (c) return c;

    const rng = mulberry32(hash2(cx, cy));
    const items = [];
    const count = 6 + Math.floor(rng() * 7);
    const ox = cx * CFG.CHUNK;
    const oy = cy * CFG.CHUNK;
    for (let i = 0; i < count; i++) {
      items.push(makeDecor(rng, ox + rng() * CFG.CHUNK, oy + rng() * CFG.CHUNK));
    }
    // 区块中心一块很淡的地表色斑，柔和径向，不会出现接缝
    const patch = {
      x: ox + CFG.CHUNK / 2 + (rng() - 0.5) * 120,
      y: oy + CFG.CHUNK / 2 + (rng() - 0.5) * 120,
      r: CFG.CHUNK * (0.95 + rng() * 0.4),
      warm: rng() < 0.5,
      a: 0.028 + rng() * 0.03,
    };
    c = { cx, cy, items, patch };
    chunks.set(key, c);
    return c;
  }

  function updateChunks() {
    const ccx = Math.floor(cam.x / CFG.CHUNK);
    const ccy = Math.floor(cam.y / CFG.CHUNK);
    const R = CFG.RENDER_R;
    for (let y = ccy - R; y <= ccy + R; y++) {
      for (let x = ccx - R; x <= ccx + R; x++) getChunk(x, y);
    }
    for (const [k, c] of chunks) {
      if (Math.abs(c.cx - ccx) > R || Math.abs(c.cy - ccy) > R) chunks.delete(k);
    }
  }

  /* ── 生成位置：相机视野外的随机边 ────────────────────── */
  function spawnPos() {
    const m = CFG.EDGE_MARGIN;
    const left = cam.x - W / 2 - m;
    const right = cam.x + W / 2 + m;
    const top = cam.y - H / 2 - m;
    const bottom = cam.y + H / 2 + m;
    switch (Math.floor(rand(0, 4))) {
      case 0: return { x: rand(left, right), y: top };
      case 1: return { x: right, y: rand(top, bottom) };
      case 2: return { x: rand(left, right), y: bottom };
      default: return { x: left, y: rand(top, bottom) };
    }
  }

  function offCamera(x, y, extra = 0) {
    return Math.abs(x - cam.x) > W / 2 + extra || Math.abs(y - cam.y) > H / 2 + extra;
  }

  /* ── 敌人 ────────────────────────────────────────────── */
  const hpScale = () => 1 + (time / 60) * 0.55;

  function spawnEnemy(type, x, y) {
    const t = TYPES[type];
    if (!t) return null;
    if (x == null) {
      const p = spawnPos();
      x = p.x; y = p.y;
    }
    if (type !== "boss" && Math.abs(x - cam.x) < W / 2 && Math.abs(y - cam.y) < H / 2) badSpawns++;
    const hp = Math.round(t.hp * (type === "boss" ? 1 + time / 120 : hpScale()));
    const e = pools.enemy.spawn();
    e.type = type; e.x = x; e.y = y; e.r = t.r; e.baseR = t.r;
    e.hp = hp; e.maxHp = hp;
    e.speed = t.speed * (type === "boss" ? 1 : rand(0.9, 1.1));
    e.dmg = t.dmg; e.xp = t.xp; e.color = t.color; e.shape = t.shape;
    e.t = rand(0, 10); e.hitT = 0; e.wob = rand(0, TAU);
    e.shootT = t.shoot ? rand(0.6, 1.6) : 0;
    e.spawnT = 0.42;
    e.lastDash = -1;
    e.ang = Math.atan2(player.y - y, player.x - x);
    e.telegraph = 0;
    e.shootWarn = 0;
    e.chargeWarn = 0;
    e.chargeAng = 0;
    e.phase = 1;
    e.boss = type === "boss";
    e.chargeT = 0; e.chargeVel = 0;
    return e;
  }

  function spawnDirector(dt) {
    if (time > CFG.total || enemies.length >= CFG.maxEnemies) return;
    spawnTimer -= dt;
    if (spawnTimer > 0) return;

    const base = Math.max(0.3, 0.92 - time * 0.0048);
    spawnTimer = base * rand(0.85, 1.15);

    const pool = ["grunt"];
    if (time > 22) pool.push("fast");
    if (time > 45) pool.push("grunt", "fast", "ranged");
    if (time > 80) pool.push("elite", "ranged");
    if (time > 115) pool.push("elite", "fast");

    const count = time < 15 ? 1 : time < 55 ? (Math.random() < 0.5 ? 2 : 1) : (Math.random() < 0.7 ? 2 : 1);
    for (let i = 0; i < count; i++) {
      const type = pool[Math.floor(Math.random() * pool.length)];
      spawnEnemy(type);
    }
  }

  /* ── 战斗 ────────────────────────────────────────────── */
  function nearestEnemy(x, y, exclude) {
    let best = null, bestD = Infinity;
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (e === exclude) continue;
      const d = (e.x - x) ** 2 + (e.y - y) ** 2;
      if (d < bestD) { bestD = d; best = e; }
    }
    return best;
  }

  function fire() {
    const p = player;
    let ang = p.aim;
    if (mouse.has && mouse.t > 0) {
      ang = Math.atan2(mouse.y + cam.y - H / 2 - p.y, mouse.x + cam.x - W / 2 - p.x);
    } else {
      const t = nearestEnemy(p.x, p.y);
      if (t) ang = Math.atan2(t.y - p.y, t.x - p.x);
    }
    p.aim = ang;
    p.recoil = 1;

    const n = p.bulletCount;
    for (let i = 0; i < n; i++) {
      const off = (i - (n - 1) / 2) * 0.13;
      const a = ang + off;
      const crit = Math.random() < p.crit;
      const b = pools.bullet.spawn();
      b.x = p.x + Math.cos(a) * (p.r + 6);
      b.y = p.y + Math.sin(a) * (p.r + 6);
      b.vx = Math.cos(a) * p.bulletSpeed;
      b.vy = Math.sin(a) * p.bulletSpeed;
      b.r = crit ? 6 : 4.5;
      b.dmg = p.damage * (crit ? p.critMult : 1);
      b.crit = crit;
      b.life = 1.5;
      b.pierce = p.pierce;
      b.bounce = p.bounce;
      b.hit = null;
    }

    for (let i = 0; i < 5; i++) {
      particle(p.x + Math.cos(ang) * 30, p.y + Math.sin(ang) * 30,
        Math.cos(ang + rand(-0.45, 0.45)) * rand(80, 230),
        Math.sin(ang + rand(-0.45, 0.45)) * rand(80, 230),
        rand(0.08, 0.2), rand(1.4, 3), i % 2 ? "#ffe7a8" : "#ffad65", "spark");
    }
    ring(p.x + Math.cos(ang) * 31, p.y + Math.sin(ang) * 31, 5, "#ffe0a0", 0.12, 2);
    sfx("shot");
  }

  let actx = null, master = null, lastShotSfx = 0;
  function initAudio() {
    if (actx) { if (actx.state === "suspended") actx.resume(); return; }
    try {
      actx = new (window.AudioContext || window.webkitAudioContext)();
      master = actx.createGain(); master.gain.value = 0.22; master.connect(actx.destination);
    } catch (_) { actx = null; }
  }
  function sfx(kind) {
    if (!actx || !master) return;
    const now = actx.currentTime;
    if (kind === "shot" && now - lastShotSfx < 0.065) return;
    if (kind === "shot") lastShotSfx = now;
    const o = actx.createOscillator(), g = actx.createGain();
    const spec = {
      shot: [180, 65, 0.07, "square", 0.11],
      hit: [360, 160, 0.06, "triangle", 0.07],
      crit: [760, 320, 0.09, "triangle", 0.09],
      hurt: [110, 42, 0.22, "sawtooth", 0.14],
      dash: [420, 120, 0.15, "sine", 0.12],
      bossDown: [140, 28, 0.75, "sawtooth", 0.16],
    }[kind] || [220, 80, 0.08, "sine", 0.08];
    o.type = spec[3]; o.frequency.setValueAtTime(spec[0], now);
    o.frequency.exponentialRampToValueAtTime(spec[1], now + spec[2]);
    g.gain.setValueAtTime(spec[4], now); g.gain.exponentialRampToValueAtTime(0.001, now + spec[2]);
    o.connect(g); g.connect(master); o.start(now); o.stop(now + spec[2]);
  }

  function ring(x, y, radius, color, life = 0.32, width = 3) {
    rings.push({ x, y, radius, color, life, max: life, width });
    if (rings.length > 36) rings.shift();
  }

  function particle(x, y, vx, vy, life, size, color, kind = "spark", gravity = 0) {
    const q = pools.part.spawn();
    q.x = x; q.y = y; q.vx = vx; q.vy = vy;
    q.life = life; q.max = life; q.r = size; q.color = color;
    q.kind = kind; q.gravity = gravity; q.rot = rand(0, TAU);
    q.spin = rand(-9, 9);
    if (parts.length > 650) pools.part.release(0);
    return q;
  }

  function burst(x, y, n, color, spd, kind = "spark") {
    for (let i = 0; i < n; i++) {
      const a = rand(0, TAU), s = rand(35, spd);
      particle(x, y, Math.cos(a) * s, Math.sin(a) * s, rand(0.28, 0.75), rand(1.1, 3.1), color, kind, 85);
    }
  }

  function doDash() {
    const p = player;
    if (state !== "playing" || p.dash > 0 || p.dashCd > 0) return;
    let dx = p.mvx, dy = p.mvy;
    if (Math.hypot(dx, dy) < 10) { dx = Math.cos(p.aim); dy = Math.sin(p.aim); }
    const d = Math.hypot(dx, dy) || 1;
    p.dash = 0.19; p.dashCd = DASH_CD;
    p.dashId++; p.invuln = Math.max(p.invuln, 0.24);
    p.mvx = dx / d * 780; p.mvy = dy / d * 780;
    ring(p.x, p.y, 20, "#8ce5f5", 0.32, 2);
    for (let i = 0; i < 14; i++) particle(p.x, p.y, -p.mvx * rand(0.08, 0.25) + rand(-60, 60), -p.mvy * rand(0.08, 0.25) + rand(-60, 60), rand(0.18, 0.4), rand(1, 3), "#8ce5f5", "mist");
    sfx("dash");
  }

  function hurtPlayer(dmg) {
    if (player.invuln > 0 || player.dash > 0 || state !== "playing") return;
    player.hp -= dmg;
    player.invuln = 0.75;
    player.hurt = 0.35;
    hurtFlash = 0.28;
    hitStop = reducedMotion ? 0 : 0.045;
    shake = Math.min(12, shake + 7);
    ring(player.x, player.y, 26, "#ff846a", 0.28, 3);
    burst(player.x, player.y, 12, "#ff9d72", 200, "ember");
    sfx("hurt");
    if (player.hp <= 0) { player.hp = 0; endGame(false); }
  }

  function damageEnemy(e, dmg, crit, px, py) {
    e.hp -= dmg;
    e.hitT = 0.11;
    ring(px, py, crit ? 15 : 9, crit ? "#fff0a8" : "#bceeff", 0.16, crit ? 2.5 : 1.5);
    for (let i = 0; i < (crit ? 8 : 4); i++) particle(px, py, rand(-160, 160), rand(-150, 90), rand(0.16, 0.36), rand(1, 2.5), crit ? "#ffe49a" : "#ff9e79", "spark", 120);
    if (crit) sfx("crit");
    const n = pools.num.spawn();
    n.x = px; n.y = py; n.vy = -46; n.life = 0.75; n.max = 0.75;
    n.text = Math.round(dmg); n.crit = crit;
    if (e.hp <= 0) killEnemy(e);
  }

  function killEnemy(e) {
    const idx = enemies.indexOf(e);
    if (idx < 0) return;
    kills++;
    score += TYPES[e.type].score || 10;

    const n = e.boss ? 8 : e.type === "elite" ? 3 : 1;
    for (let k = 0; k < n; k++) {
      const g = pools.gem.spawn();
      g.x = e.x + rand(-12, 12); g.y = e.y + rand(-12, 12);
      g.vx = rand(-40, 40); g.vy = rand(-40, 40);
      g.val = Math.max(1, Math.round(e.xp / n));
      g.r = e.boss ? 9 : 5;
      g.phase = rand(0, TAU);
    }

    burst(e.x, e.y, e.boss ? 60 : e.type === "elite" ? 24 : 14, e.color, e.boss ? 420 : 240, "ember");
    burst(e.x, e.y, e.boss ? 22 : 5, "#b8c5c4", 100, "mist");
    ring(e.x, e.y, e.r * 1.2, e.color, e.boss ? 0.7 : 0.3, e.boss ? 7 : 3);
    sfx(e.boss ? "bossDown" : "hit");

    if (e.boss) { shake = 18; pools.enemy.release(idx); endGame(true); return; }
    pools.enemy.release(idx);
  }

  function explode(x, y, radius, dmg) {
    for (let i = enemies.length - 1; i >= 0; i--) {
      const e = enemies[i];
      if (Math.hypot(e.x - x, e.y - y) < radius + e.r) damageEnemy(e, dmg, false, e.x, e.y - e.r);
    }
    burst(x, y, 14, "#ffb15c", 220, "ember");
    ring(x, y, radius * 0.65, "#ffc077", 0.28, 4);
    shake = Math.max(shake, 3);
  }

  /* ── 更新 ────────────────────────────────────────────── */
  function update(dt) {
    if (hitStop > 0) { hitStop -= dt; dt *= 0.16; }
    time += dt;
    mouse.t = Math.max(0, mouse.t - dt);
    shake = Math.max(0, shake - dt * 26);
    hurtFlash = Math.max(0, hurtFlash - dt);
    for (let i = rings.length - 1; i >= 0; i--) {
      rings[i].life -= dt;
      if (rings[i].life <= 0) rings.splice(i, 1);
    }

    if (time >= CFG.total) { endGame(true); return; }

    if (!bossSpawned && time >= CFG.bossAt) {
      bossSpawned = true;
      spawnEnemy("boss", player.x, player.y - H * 0.62);
      toast("BOSS 来了 · 别被撞上", 2400);
      el.timerHint.textContent = "击败 BOSS";
      shake = 10;
    }

    /* 玩家移动：起步和停步有重量，闪避保留明确的短窗口 */
    let mx = 0, my = 0;
    if (keys.has("a") || keys.has("arrowleft")) mx -= 1;
    if (keys.has("d") || keys.has("arrowright")) mx += 1;
    if (keys.has("w") || keys.has("arrowup")) my -= 1;
    if (keys.has("s") || keys.has("arrowdown")) my += 1;
    mx += stick.x; my += stick.y;

    const m = Math.hypot(mx, my);
    if (m > 1) { mx /= m; my /= m; }
    player.dashCd = Math.max(0, player.dashCd - dt);
    if (dashRequested) { dashRequested = false; doDash(); }
    if (player.dash > 0) {
      player.dash -= dt;
      if (Math.random() < dt * 70) particle(player.x, player.y, -player.mvx * 0.12, -player.mvy * 0.12, 0.28, 5, "#91dbe4", "mist");
      if (player.dash <= 0) { player.mvx *= 0.36; player.mvy *= 0.36; }
    } else {
      const accel = 1 - Math.exp(-20 * dt);
      player.mvx += (mx * player.speed - player.mvx) * accel;
      player.mvy += (my * player.speed - player.mvy) * accel;
    }
    player.x += player.mvx * dt;
    player.y += player.mvy * dt;

    const moveSpeed = Math.hypot(player.mvx, player.mvy);
    if (moveSpeed > 20) {
      player.walkPhase += dt * (8 + moveSpeed * 0.018);
      player.trail.unshift({ x: player.x, y: player.y, a: player.aim });
      if (player.trail.length > 7) player.trail.pop();
      player.stepT -= dt;
      if (player.stepT <= 0) {
        player.stepT = player.dash > 0 ? 0.025 : 0.16;
        particle(player.x + rand(-8, 8), player.y + rand(-5, 8), rand(-18, 18), rand(-14, 6), rand(0.22, 0.5), rand(2, 5), "#8ba4a8", "mist");
      }
    } else if (player.trail.length) player.trail.pop();

    player.breath += dt;
    player.recoil = Math.max(0, player.recoil - dt * 6);
    player.invuln = Math.max(0, player.invuln - dt);
    player.hurt = Math.max(0, player.hurt - dt);
    if (player.regen > 0) player.hp = Math.min(player.maxHp, player.hp + player.regen * dt);

    /* 相机：缓动 + 速度前瞻 */
    const lookX = clamp(player.mvx * 0.16, -110, 110);
    const lookY = clamp(player.mvy * 0.16, -90, 90);
    const k = 1 - Math.exp(-7 * dt);
    cam.x += (player.x + lookX - cam.x) * k;
    cam.y += (player.y + lookY - cam.y) * k;

    updateChunks();

    /* 开火 */
    player.fireTimer -= dt;
    if (player.fireTimer <= 0 && enemies.length) {
      player.fireTimer += player.fireInterval;
      fire();
    }

    /* 子弹 */
    for (let i = bullets.length - 1; i >= 0; i--) {
      const b = bullets[i];
      b.x += b.vx * dt; b.y += b.vy * dt;
      b.life -= dt;
      if (b.life <= 0 || offCamera(b.x, b.y, 80)) { pools.bullet.release(i); continue; }

      for (let j = enemies.length - 1; j >= 0; j--) {
        const e = enemies[j];
        if (b.hit && b.hit.has(e)) continue;
        if ((b.x - e.x) ** 2 + (b.y - e.y) ** 2 < (b.r + e.r) ** 2) {
          damageEnemy(e, b.dmg, b.crit, b.x, b.y);
          if (player.aoe > 0) explode(b.x, b.y, player.aoe, b.dmg * 0.5);

          if (b.bounce > 0) {
            const next = nearestEnemy(b.x, b.y, e);
            if (next) {
              b.bounce--;
              const a = Math.atan2(next.y - b.y, next.x - b.x);
              const sp = Math.hypot(b.vx, b.vy);
              b.vx = Math.cos(a) * sp; b.vy = Math.sin(a) * sp;
              b.hit = b.hit || new Set();
              b.hit.add(e);
              b.life = Math.max(b.life, 0.7);
              break;
            }
          }

          if (b.pierce > 0) {
            b.pierce--;
            b.hit = b.hit || new Set();
            b.hit.add(e);
          } else {
            pools.bullet.release(i);
          }
          break;
        }
      }
    }

    /* 敌人 */
    const despawnD = Math.max(W, H) * 1.05 + 320;
    for (let i = enemies.length - 1; i >= 0; i--) {
      const e = enemies[i];
      e.t += dt;
      e.hitT = Math.max(0, e.hitT - dt);

      // 离相机太远就回收（进池，不销毁）
      if (!e.boss && Math.hypot(e.x - cam.x, e.y - cam.y) > despawnD) {
        pools.enemy.release(i);
        continue;
      }

      const dx = player.x - e.x, dy = player.y - e.y;
      const dist = Math.hypot(dx, dy) || 1;
      const ux = dx / dist, uy = dy / dist;
      e.ang = Math.atan2(dy, dx);
      e.spawnT = Math.max(0, e.spawnT - dt);

      /* 小范围分离，保留包围压力但不再叠成一个人 */
      if (dist > 1) {
        for (const other of enemies) {
          if (other === e) continue;
          const ox = e.x - other.x, oy = e.y - other.y;
          const od = Math.hypot(ox, oy) || 0.01;
          const minD = (e.r + other.r) * 0.82;
          if (od < minD) {
            const push = Math.min(80, (minD - od) * 6) * dt;
            e.x += ox / od * push; e.y += oy / od * push;
          }
        }
      }

      if (e.spawnT > 0) continue;

      if (e.boss) {
        e.phase = e.hp < e.maxHp * 0.5 ? 2 : 1;
        let sp = e.speed;
        if (e.chargeVel > 0) {
          e.chargeVel -= dt;
          e.x += Math.cos(e.chargeAng) * 310 * dt;
          e.y += Math.sin(e.chargeAng) * 310 * dt;
          if (Math.random() < dt * 35) particle(e.x, e.y, rand(-30, 30), rand(-30, 30), 0.28, 4, "#ff736d", "mist");
        } else if (e.chargeWarn > 0) {
          e.chargeWarn -= dt;
          if (e.chargeWarn <= 0) { e.chargeVel = 0.62; sfx("dash"); }
        } else {
          e.chargeT -= dt;
          e.x += ux * sp * dt; e.y += uy * sp * dt;
          if (e.chargeT <= 0) {
            e.chargeT = rand(4.5, 6);
            e.chargeWarn = 0.82;
            e.chargeAng = Math.atan2(dy, dx);
          }
        }

        e.shootT -= dt;
        if (e.shootT <= 0 && e.chargeWarn <= 0 && e.chargeVel <= 0) {
          e.shootT = e.phase === 2 ? 1.65 : 2.5;
          const n = e.phase === 2 ? 18 : 12, base = rand(0, TAU);
          for (let k = 0; k < n; k++) {
            const a = base + (k / n) * TAU;
            const q = pools.ebullet.spawn();
            q.x = e.x + Math.cos(a) * e.r; q.y = e.y + Math.sin(a) * e.r;
            q.vx = Math.cos(a) * 190; q.vy = Math.sin(a) * 190;
            q.r = 7; q.dmg = 12; q.life = 4;
          }
          ring(e.x, e.y, e.r, "#ff7485", 0.4, 4);
          shake = Math.max(shake, 5);
        }
      } else if (e.type === "ranged") {
        const want = 245;
        if (e.shootWarn <= 0) {
          const strafe = Math.sin(e.t * 0.85 + e.wob) * 0.55;
          if (dist > want + 30) { e.x += ux * e.speed * dt; e.y += uy * e.speed * dt; }
          else if (dist < want - 40) { e.x -= ux * e.speed * 0.9 * dt; e.y -= uy * e.speed * 0.9 * dt; }
          e.x += -uy * strafe * e.speed * dt; e.y += ux * strafe * e.speed * dt;
          e.shootT -= dt;
          if (e.shootT <= 0) { e.shootWarn = 0.58; e.telegraph = Math.atan2(dy, dx); }
        } else {
          e.shootWarn -= dt;
          if (e.shootWarn <= 0) {
            e.shootT = TYPES.ranged.shoot * rand(0.9, 1.15);
            const a = e.telegraph;
            const q = pools.ebullet.spawn();
            q.x = e.x; q.y = e.y; q.vx = Math.cos(a) * 240; q.vy = Math.sin(a) * 240;
            q.r = 6; q.dmg = e.dmg; q.life = 3.2;
            ring(e.x, e.y, e.r, "#d6b4ff", 0.22, 2);
          }
        }
      } else {
        const wob = Math.sin(e.t * 2.2 + e.wob) * (e.type === "fast" ? 0.6 : 0.22);
        e.x += (ux - uy * wob) * e.speed * dt;
        e.y += (uy + ux * wob) * e.speed * dt;
      }

      if (dist < e.r + player.r + 2) {
        hurtPlayer(e.dmg);
        e.x -= ux * 18; e.y -= uy * 18;
        if (player.dash > 0 && e.lastDash !== player.dashId) {
          e.lastDash = player.dashId;
          damageEnemy(e, 18, false, e.x, e.y - e.r);
          e.x -= ux * 36; e.y -= uy * 36;
        }
      }
    }

    /* 敌方子弹 */
    for (let i = ebullets.length - 1; i >= 0; i--) {
      const b = ebullets[i];
      b.x += b.vx * dt; b.y += b.vy * dt;
      b.life -= dt;
      if (b.life <= 0 || offCamera(b.x, b.y, 60)) { pools.ebullet.release(i); continue; }
      if ((b.x - player.x) ** 2 + (b.y - player.y) ** 2 < (b.r + player.r * 0.8) ** 2) {
        hurtPlayer(b.dmg);
        pools.ebullet.release(i);
      }
    }

    /* 经验宝石 */
    for (let i = gems.length - 1; i >= 0; i--) {
      const g = gems[i];
      g.phase += dt * 3;
      if (offCamera(g.x, g.y, 140)) { pools.gem.release(i); continue; }

      const dx = player.x - g.x, dy = player.y - g.y;
      const d = Math.hypot(dx, dy) || 1;
      const soft = player.pickup * 2.1;
      if (d < soft) {
        const pull = d < 80 ? 760 : d < player.pickup ? 420 : 170;
        g.x += (dx / d) * pull * dt;
        g.y += (dy / d) * pull * dt;
        if (d < player.r + 12) {
          gems.splice(i, 1);
          pools.gem.free.push(g);
          gainXp(g.val);
          score += 2;
          continue;
        }
      } else {
        g.x += g.vx * dt; g.y += g.vy * dt;
        g.vx *= 0.96; g.vy *= 0.96;
      }
    }

    /* 粒子 / 数字 */
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      p.life -= dt;
      if (p.life <= 0) { pools.part.release(i); continue; }
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.vy += (p.gravity || 0) * dt;
      p.rot += p.spin * dt;
      p.vx *= Math.pow(p.kind === "mist" ? 0.4 : 0.06, dt);
      p.vy *= Math.pow(p.kind === "mist" ? 0.4 : 0.06, dt);
    }
    for (let i = nums.length - 1; i >= 0; i--) {
      const n = nums[i];
      n.life -= dt;
      if (n.life <= 0) { pools.num.release(i); continue; }
      n.y += n.vy * dt;
      n.vy *= 0.92;
    }

    /* 刷怪 */
    if (!bossSpawned) spawnDirector(dt);
    else if (time < CFG.total - 10 && Math.random() < dt * 0.35 && enemies.length < 26) spawnEnemy("grunt");
  }

  /* ── 视差层 ──────────────────────────────────────────────
     规则：在 translate(-cam) 的空间里画，位置再额外加 cam*(1-p)，
     屏幕上就表现为 p 倍速滚动。p<1 更慢（远），p>1 更快（近）。
     ─────────────────────────────────────────────────────── */

  // 云影：比地面慢，像大块云从头顶飘过
  function drawCloudShadows() {
    const p = 0.45;
    const step = 760;
    const offX = cam.x * (1 - p);
    const offY = cam.y * (1 - p);
    const left = cam.x - W / 2 - 260;
    const top = cam.y - H / 2 - 260;
    const i0 = Math.floor((left - offX) / step) - 1;
    const j0 = Math.floor((top - offY) / step) - 1;

    for (let i = i0; i < i0 + Math.ceil(W / step) + 3; i++) {
      for (let j = j0; j < j0 + Math.ceil(H / step) + 3; j++) {
        const r = mulberry32(hash2(i, j * 7 + 3));
        const x = i * step + offX + r() * step * 0.7;
        const y = j * step + offY + r() * step * 0.7;
        const rx = 140 + r() * 200;
        const ry = rx * (0.45 + r() * 0.35);
        const g = ctx.createRadialGradient(x, y, 0, x, y, rx);
        g.addColorStop(0, "rgba(36,18,9,.10)");
        g.addColorStop(1, "rgba(40,20,10,0)");
        ctx.fillStyle = g;
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(1, ry / rx);
        ctx.beginPath();
        ctx.arc(0, 0, rx, 0, TAU);
        ctx.fill();
        ctx.restore();
      }
    }
  }

  // 尘雾：比地面快，贴着镜头飘
  function drawMist() {
    const p = 1.28;
    const step = 520;
    const ox = (cam.x * p) % step;
    const oy = (cam.y * p) % step;
    for (let i = -1; i < Math.ceil(W / step) + 2; i++) {
      for (let j = -1; j < Math.ceil(H / step) + 2; j++) {
        const r = mulberry32(hash2(i * 3 + 1, j * 5 + 2));
        const x = i * step - ox + r() * step;
        const y = j * step - oy + r() * step;
        const rx = 150 + r() * 190;
        const g = ctx.createRadialGradient(x, y, 0, x, y, rx);
        g.addColorStop(0, `rgba(255,196,140,${0.018 + r() * 0.022})`);
        g.addColorStop(1, "rgba(255,196,140,0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, rx, 0, TAU);
        ctx.fill();
      }
    }
  }

  // 玩家脚下的一团暖光，让画面不至于死黑
  function drawPlayerLight() {
    const g = ctx.createRadialGradient(player.x, player.y, 0, player.x, player.y, 260);
    g.addColorStop(0, "rgba(255,180,110,.07)");
    g.addColorStop(1, "rgba(255,180,110,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(player.x, player.y, 260, 0, TAU);
    ctx.fill();
  }

  /* ── 渲染 ────────────────────────────────────────────── */
  function render() {
    const sx = shake > 0 ? rand(-shake, shake) : 0;
    const sy = shake > 0 ? rand(-shake, shake) : 0;

    ctx.fillStyle = COL.ground;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    ctx.translate(W / 2 - cam.x + sx, H / 2 - cam.y + sy);

    drawGround();          // 1x 街道
    drawPuddles();
    drawStreetFurniture(); // 车、路灯
    drawCloudShadows();    // 0.45x 云影
    drawPlayerLight();
    drawDecor();           // 1x 装饰
    drawGems();
    drawEnemies();
    drawBullets();
    drawPlayerWorld();
    drawParticles();
    drawNums();

    ctx.restore();

    drawMist();            // 1.28x 尘雾
    drawRain();
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, W, H);
    if (hurtFlash > 0) {
      ctx.fillStyle = `rgba(210,45,32,${hurtFlash * 0.36})`;
      ctx.fillRect(0, 0, W, H);
    }

    drawBossBar();
    drawMinimap();
  }

  function drawRain() {
    ctx.save();
    ctx.strokeStyle = "#a4d5df";
    ctx.lineWidth = 0.8;
    const motionTime = reducedMotion ? 0 : time;
    for (const r of rain) {
      const x = ((r.x * (W + 180) - motionTime * 85 * r.speed) % (W + 180) + W + 180) % (W + 180) - 90;
      const y = ((r.y * (H + 90) + motionTime * 420 * r.speed) % (H + 90)) - 45;
      ctx.globalAlpha = r.a;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - r.len * 0.32, y + r.len); ctx.stroke();
    }
    ctx.restore();
  }

  function drawGround() {
    const S = STREET;
    const l = cam.x - W / 2 - 90, t = cam.y - H / 2 - 90;
    const r = l + W + 180, b = t + H + 180;

    // 街区底色：冷灰混凝土 + 克制的砖缝
    ctx.fillStyle = "#29373a";
    ctx.fillRect(l, t, r - l, b - t);

    const tile = 48;
    ctx.strokeStyle = "rgba(170,205,201,.07)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = Math.floor(l / tile) * tile; x < r; x += tile) { ctx.moveTo(x, t); ctx.lineTo(x, b); }
    for (let y = Math.floor(t / tile) * tile; y < b; y += tile) { ctx.moveTo(l, y); ctx.lineTo(r, y); }
    ctx.stroke();

    const kx0 = Math.floor((l - S.ROAD / 2) / S.BLOCK) - 1;
    const kx1 = Math.ceil((r + S.ROAD / 2) / S.BLOCK) + 1;
    const ky0 = Math.floor((t - S.ROAD / 2) / S.BLOCK) - 1;
    const ky1 = Math.ceil((b + S.ROAD / 2) / S.BLOCK) + 1;

    // 沥青路面
    ctx.fillStyle = "#101d25";
    for (let k = kx0; k <= kx1; k++) {
      const x = k * S.BLOCK - S.ROAD / 2;
      if (x > r || x + S.ROAD < l) continue;
      ctx.fillRect(x, t, S.ROAD, b - t);
    }
    for (let k = ky0; k <= ky1; k++) {
      const y = k * S.BLOCK - S.ROAD / 2;
      if (y > b || y + S.ROAD < t) continue;
      ctx.fillRect(l, y, r - l, S.ROAD);
    }

    // 路缘：上面受光，下面有一道深色侧面
    ctx.strokeStyle = "#526465";
    ctx.lineWidth = 7;
    for (let k = kx0; k <= kx1; k++) {
      const x = k * S.BLOCK - S.ROAD / 2;
      if (x > r || x + S.ROAD < l) continue;
      ctx.beginPath();
      ctx.moveTo(x, t); ctx.lineTo(x, b);
      ctx.moveTo(x + S.ROAD, t); ctx.lineTo(x + S.ROAD, b);
      ctx.stroke();
    }
    for (let k = ky0; k <= ky1; k++) {
      const y = k * S.BLOCK - S.ROAD / 2;
      if (y > b || y + S.ROAD < t) continue;
      ctx.beginPath();
      ctx.moveTo(l, y); ctx.lineTo(r, y);
      ctx.moveTo(l, y + S.ROAD); ctx.lineTo(r, y + S.ROAD);
      ctx.stroke();
    }

    // 车道虚线
    ctx.fillStyle = "rgba(224,194,115,.6)";
    for (let k = kx0; k <= kx1; k++) {
      const cx = k * S.BLOCK;
      if (cx < l - 10 || cx > r + 10) continue;
      for (let y = Math.floor(t / 128) * 128; y < b; y += 128) {
        if (Math.abs(((y + 64) % S.BLOCK + S.BLOCK) % S.BLOCK - 0) < 120) continue;
        ctx.fillRect(cx - 3, y, 6, 56);
      }
    }
    for (let k = ky0; k <= ky1; k++) {
      const cy = k * S.BLOCK;
      if (cy < t - 10 || cy > b + 10) continue;
      for (let x = Math.floor(l / 128) * 128; x < r; x += 128) {
        ctx.fillRect(x, cy - 3, 56, 6);
      }
    }

    // 斑马线
    ctx.fillStyle = "rgba(188,216,215,.4)";
    for (let kx = kx0; kx <= kx1; kx++) {
      for (let ky = ky0; ky <= ky1; ky++) {
        const ix = kx * S.BLOCK, iy = ky * S.BLOCK;
        if (ix < l - 260 || ix > r + 260 || iy < t - 260 || iy > b + 260) continue;
        for (let i = 0; i < 6; i++) {
          const off = -S.ROAD / 2 + 20 + i * 28;
          ctx.fillRect(ix + off, iy - S.ROAD / 2 - 44, 14, 30);
          ctx.fillRect(ix + off, iy + S.ROAD / 2 + 14, 14, 30);
          ctx.fillRect(ix - S.ROAD / 2 - 44, iy + off, 30, 14);
          ctx.fillRect(ix + S.ROAD / 2 + 14, iy + off, 30, 14);
        }
      }
    }
  }

  /* ── 街上会动/会亮的东西：车、路灯 ──────────────────── */
  function drawPuddles() {
    const step = 360;
    const left = cam.x - W / 2, top = cam.y - H / 2;
    for (let i = Math.floor(left / step) - 1; i < Math.ceil((left + W) / step) + 1; i++) {
      for (let j = Math.floor(top / step) - 1; j < Math.ceil((top + H) / step) + 1; j++) {
        const r = mulberry32(hash2(i * 3 + 19, j * 7 + 11));
        const x = i * step + r() * step, y = j * step + r() * step;
        const rx = 35 + r() * 65, ry = rx * (0.22 + r() * 0.2);
        ctx.fillStyle = "rgba(5,21,31,.35)";
        ctx.beginPath(); ctx.ellipse(x, y, rx, ry, -0.22, 0, TAU); ctx.fill();
        ctx.strokeStyle = "rgba(143,198,209,.12)"; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.ellipse(x, y - 1, rx * 0.9, ry * 0.78, -0.22, Math.PI, Math.PI * 1.85); ctx.stroke();
        ctx.strokeStyle = "rgba(255,198,112,.16)";
        ctx.beginPath(); ctx.moveTo(x - rx * 0.28, y); ctx.lineTo(x + rx * 0.12, y - 1); ctx.stroke();
      }
    }
  }

  function drawCar(x, y, rot, seed = 0) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    const hue = (seed * 37) % 4;
    const body = ["#40636b", "#70484a", "#65634b", "#3b536d"][hue | 0];
    ctx.fillStyle = "rgba(0,0,0,.42)";
    roundRect(-28, -12, 58, 29, 9); ctx.fill();
    ctx.fillStyle = "#0a1116";
    ctx.fillRect(-18, -16, 10, 4); ctx.fillRect(9, -16, 10, 4);
    ctx.fillRect(-18, 12, 10, 4); ctx.fillRect(9, 12, 10, 4);
    ctx.fillStyle = body;
    roundRect(-26, -13, 52, 26, 8); ctx.fill();
    const shine = ctx.createLinearGradient(0, -13, 0, 13);
    shine.addColorStop(0, "rgba(194,232,234,.3)");
    shine.addColorStop(0.35, "rgba(194,232,234,.04)");
    shine.addColorStop(1, "rgba(0,0,0,.28)");
    ctx.fillStyle = shine; roundRect(-25, -12, 50, 24, 7); ctx.fill();
    ctx.fillStyle = "#142a36";
    ctx.beginPath(); ctx.moveTo(-9, -10); ctx.lineTo(9, -10); ctx.lineTo(14, -7); ctx.lineTo(14, 7); ctx.lineTo(9, 10); ctx.lineTo(-9, 10); ctx.lineTo(-14, 6); ctx.lineTo(-14, -6); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = "rgba(148,205,218,.35)"; ctx.lineWidth = 1; ctx.stroke();
    ctx.strokeStyle = body; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(-3, -10); ctx.lineTo(-3, 10); ctx.moveTo(7, -9); ctx.lineTo(7, 9); ctx.stroke();
    ctx.fillStyle = "#ffe1a1"; ctx.fillRect(22, -9, 3, 5); ctx.fillRect(22, 4, 3, 5);
    ctx.fillStyle = "#ee6b55"; ctx.fillRect(-26, -9, 2, 5); ctx.fillRect(-26, 4, 2, 5);
    ctx.fillStyle = "rgba(221,244,241,.38)"; ctx.fillRect(17, -2, 5, 4);
    ctx.restore();
  }

  function drawLamp(x, y) {
    // 湿地反光、灯杆底座和顶部灯罩
    const g = ctx.createRadialGradient(x, y, 0, x, y, 175);
    g.addColorStop(0, "rgba(255,199,116,.25)");
    g.addColorStop(0.35, "rgba(255,179,90,.09)");
    g.addColorStop(1, "rgba(255,168,80,0)");
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.ellipse(x, y + 20, 160, 125, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = "rgba(255,187,92,.1)";
    ctx.beginPath(); ctx.ellipse(x + 20, y + 38, 8, 42, -0.35, 0, TAU); ctx.fill();
    ctx.fillStyle = "#15252b"; ctx.beginPath(); ctx.arc(x, y, 7, 0, TAU); ctx.fill();
    ctx.fillStyle = "#607273"; ctx.beginPath(); ctx.arc(x - 1, y - 1, 4.5, 0, TAU); ctx.fill();
    ctx.fillStyle = "#ffe3a8"; ctx.shadowColor = "#ffd18a"; ctx.shadowBlur = 12;
    ctx.beginPath(); ctx.arc(x, y, 3.2, 0, TAU); ctx.fill(); ctx.shadowBlur = 0;
  }

  function drawStreetFurniture() {
    const S = STREET;
    const l = cam.x - W / 2 - 120, r = cam.x + W / 2 + 120;
    const t = cam.y - H / 2 - 120, b = cam.y + H / 2 + 120;

    // 竖向路：路边停车
    const kx0 = Math.floor((l - S.ROAD / 2) / S.BLOCK) - 1;
    const kx1 = Math.ceil((r + S.ROAD / 2) / S.BLOCK) + 1;
    const seg = 240;
    for (let k = kx0; k <= kx1; k++) {
      const cx = k * S.BLOCK;
      if (cx < l - 60 || cx > r + 60) continue;
      for (let i = Math.floor(t / seg); i <= Math.ceil(b / seg); i++) {
        const rnd = mulberry32(hash2(k * 131 + 7, i * 17 + 3));
        if (rnd() > 0.42) continue;
        const y = i * seg + rnd() * seg * 0.8;
        const side = rnd() < 0.5 ? -1 : 1;
        drawCar(cx + side * (S.ROAD / 2 - 30), y, Math.PI / 2, k * 13 + i);
      }
    }

    // 横向路：路边停车
    const ky0 = Math.floor((t - S.ROAD / 2) / S.BLOCK) - 1;
    const ky1 = Math.ceil((b + S.ROAD / 2) / S.BLOCK) + 1;
    for (let k = ky0; k <= ky1; k++) {
      const cy = k * S.BLOCK;
      if (cy < t - 60 || cy > b + 60) continue;
      for (let i = Math.floor(l / seg); i <= Math.ceil(r / seg); i++) {
        const rnd = mulberry32(hash2(i * 29 + 5, k * 191 + 11));
        if (rnd() > 0.38) continue;
        const x = i * seg + rnd() * seg * 0.8;
        const side = rnd() < 0.5 ? -1 : 1;
        drawCar(x, cy + side * (S.ROAD / 2 - 30), 0, k * 17 + i);
      }
    }

    // 路口四角的路灯
    for (let kx = kx0; kx <= kx1; kx++) {
      for (let ky = ky0; ky <= ky1; ky++) {
        const ix = kx * S.BLOCK, iy = ky * S.BLOCK;
        if (ix < l - 200 || ix > r + 200 || iy < t - 200 || iy > b + 200) continue;
        const off = S.ROAD / 2 + 26;
        drawLamp(ix - off, iy - off);
        drawLamp(ix + off, iy + off);
      }
    }
  }

  function drawDecor() {
    const left = cam.x - W / 2 - 80, right = cam.x + W / 2 + 80;
    const top = cam.y - H / 2 - 80, bottom = cam.y + H / 2 + 80;

    for (const c of chunks.values()) {
      for (const d of c.items) {
        if (d.x < left || d.x > right || d.y < top || d.y > bottom) continue;
        switch (d.type) {
          case "tree": {
            // 树冠 + 影子
            ctx.fillStyle = "rgba(0,0,0,.28)";
            ctx.beginPath();
            ctx.ellipse(d.x + 6, d.y + 8, d.r * 0.9, d.r * 0.5, 0, 0, TAU);
            ctx.fill();
            ctx.fillStyle = "#294c47";
            ctx.beginPath();
            ctx.arc(d.x, d.y, d.r, 0, TAU);
            ctx.fill();
            ctx.fillStyle = "#42635a";
            ctx.beginPath();
            ctx.arc(d.x - d.r * 0.28, d.y - d.r * 0.3, d.r * 0.62, 0, TAU);
            ctx.fill();
            ctx.fillStyle = "#1e3a36";
            ctx.beginPath();
            ctx.arc(d.x + d.r * 0.3, d.y + d.r * 0.22, d.r * 0.45, 0, TAU);
            ctx.fill();
            break;
          }
          case "bench": {
            ctx.save();
            ctx.translate(d.x, d.y);
            ctx.rotate(d.rot);
            ctx.fillStyle = "rgba(0,0,0,.28)";
            roundRect(-d.w / 2 + 3, -8 + 4, d.w, 14, 4);
            ctx.fill();
            ctx.fillStyle = "#6a4a2e";
            roundRect(-d.w / 2, -9, d.w, 16, 4);
            ctx.fill();
            ctx.fillStyle = "#8a6440";
            roundRect(-d.w / 2, -9, d.w, 4, 2);
            ctx.fill();
            ctx.fillStyle = "#2c241e";
            ctx.fillRect(-d.w / 2 + 4, 6, 4, 5);
            ctx.fillRect(d.w / 2 - 8, 6, 4, 5);
            ctx.restore();
            break;
          }
          case "planter": {
            ctx.fillStyle = "rgba(0,0,0,.28)";
            roundRect(d.x - d.w / 2 + 3, d.y - d.h / 2 + 5, d.w, d.h, 4);
            ctx.fill();
            ctx.fillStyle = "#5c4530";
            roundRect(d.x - d.w / 2, d.y - d.h / 2, d.w, d.h, 4);
            ctx.fill();
            ctx.fillStyle = "#294c47";
            ctx.beginPath();
            ctx.arc(d.x, d.y - 2, d.w * 0.32, 0, TAU);
            ctx.fill();
            break;
          }
          case "bin": {
            ctx.fillStyle = "rgba(0,0,0,.3)";
            ctx.beginPath();
            ctx.ellipse(d.x + 2, d.y + 4, d.r, d.r * 0.6, 0, 0, TAU);
            ctx.fill();
            ctx.fillStyle = "#3a4a44";
            ctx.beginPath();
            ctx.arc(d.x, d.y, d.r, 0, TAU);
            ctx.fill();
            ctx.strokeStyle = "rgba(220,240,230,.25)";
            ctx.lineWidth = 1.5;
            ctx.stroke();
            break;
          }
          case "hydrant": {
            ctx.fillStyle = "rgba(0,0,0,.28)";
            ctx.beginPath();
            ctx.ellipse(d.x + 2, d.y + 4, 7, 4, 0, 0, TAU);
            ctx.fill();
            ctx.fillStyle = "#b0362a";
            ctx.beginPath();
            ctx.arc(d.x, d.y, 6.5, 0, TAU);
            ctx.fill();
            ctx.fillStyle = "#e05a42";
            ctx.beginPath();
            ctx.arc(d.x, d.y, 4, 0, TAU);
            ctx.fill();
            break;
          }
          case "cone": {
            ctx.fillStyle = "rgba(0,0,0,.25)";
            ctx.beginPath();
            ctx.ellipse(d.x + 2, d.y + 4, 10, 5, 0, 0, TAU);
            ctx.fill();
            ctx.fillStyle = "#d4632a";
            ctx.beginPath();
            ctx.moveTo(d.x - 7, d.y + 3);
            ctx.lineTo(d.x, d.y - 9);
            ctx.lineTo(d.x + 7, d.y + 3);
            ctx.closePath();
            ctx.fill();
            ctx.fillStyle = "rgba(255,240,220,.85)";
            ctx.fillRect(d.x - 4.5, d.y - 3, 9, 3);
            break;
          }
        }
      }
    }
  }

  /* ── 玩家：俯视角色，衣服、关节、武器各自独立 ─────────── */
  function drawHero(x, y, scale, aim, phase, recoil, alpha = 1, ghost = false) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x, y);
    ctx.rotate(aim);
    ctx.scale(scale, scale);
    const stride = Math.sin(phase) * 5;
    const bob = Math.abs(Math.cos(phase)) * 0.7;
    ctx.translate(0, -bob);

    // 鞋和裤腿，鞋尖朝身体前方
    for (const side of [-1, 1]) {
      const sx = -5 + stride * side;
      ctx.fillStyle = ghost ? "#4f8992" : "#17272e";
      ctx.beginPath(); ctx.ellipse(sx, side * 6.5, 6, 3.6, 0, 0, TAU); ctx.fill();
      ctx.strokeStyle = ghost ? "#69aab2" : "#2c424b"; ctx.lineWidth = 5;
      ctx.beginPath(); ctx.moveTo(-1, side * 5.5); ctx.lineTo(sx, side * 6.5); ctx.stroke();
    }

    // 后摆和衣身，肩宽大于腰宽
    ctx.fillStyle = ghost ? "#528b93" : "#1e414e";
    ctx.beginPath(); ctx.moveTo(-12, -7); ctx.lineTo(4, -10); ctx.quadraticCurveTo(10, -9, 10, -5); ctx.lineTo(10, 5); ctx.quadraticCurveTo(9, 10, 3, 10); ctx.lineTo(-12, 7); ctx.lineTo(-9, 0); ctx.closePath(); ctx.fill();
    ctx.fillStyle = ghost ? "#75aeb3" : "#386678";
    ctx.beginPath(); ctx.moveTo(-6, -8); ctx.lineTo(5, -9); ctx.lineTo(7, -5); ctx.lineTo(7, 5); ctx.lineTo(3, 8); ctx.lineTo(-6, 7); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = ghost ? "#a7e4e5" : "rgba(170,224,232,.65)"; ctx.lineWidth = 0.9;
    ctx.beginPath(); ctx.moveTo(-7, -8); ctx.lineTo(4, -9); ctx.moveTo(-7, 8); ctx.lineTo(4, 9); ctx.stroke();

    // 背包、黄铜扣和橙色围巾是远距离识别点
    ctx.fillStyle = ghost ? "#c19b74" : "#bc5b3e";
    roundRect(-11, -5, 5, 10, 2); ctx.fill();
    ctx.fillStyle = "#e6ad69"; ctx.fillRect(-7, -6, 2, 12);
    ctx.fillStyle = ghost ? "#cbab8d" : "#e5804d";
    ctx.beginPath(); ctx.moveTo(-8, -2); ctx.quadraticCurveTo(-16 - Math.abs(stride), -5, -21 - Math.abs(stride), 2); ctx.lineTo(-18, 4); ctx.quadraticCurveTo(-13, 0, -8, 2); ctx.closePath(); ctx.fill();

    // 两只手共同握枪，避免武器漂浮
    const rec = recoil * 3.5;
    ctx.strokeStyle = ghost ? "#76aeb3" : "#315363"; ctx.lineWidth = 4.5; ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(3, -8); ctx.lineTo(10 - rec, -4); ctx.lineTo(14 - rec, -2); ctx.moveTo(4, 8); ctx.lineTo(11 - rec, 5); ctx.lineTo(17 - rec, 2); ctx.stroke();
    ctx.fillStyle = ghost ? "#c4d7d5" : "#d5ad8e";
    ctx.beginPath(); ctx.arc(14 - rec, -2, 2.1, 0, TAU); ctx.arc(17 - rec, 2, 2.1, 0, TAU); ctx.fill();

    // 步枪：枪托、机匣、护木、枪口和瞄具
    ctx.fillStyle = ghost ? "#3a5960" : "#111c25";
    ctx.fillRect(5 - rec, -2.5, 8, 5);
    const metal = ctx.createLinearGradient(0, -2.5, 0, 2.5);
    metal.addColorStop(0, ghost ? "#8aafb3" : "#8aa4ac"); metal.addColorStop(0.35, ghost ? "#547b82" : "#3b525f"); metal.addColorStop(1, "#17232c");
    ctx.fillStyle = metal; roundRect(12 - rec, -2.4, 14, 4.8, 1); ctx.fill();
    ctx.fillStyle = "#14232b"; ctx.fillRect(16 - rec, 2, 4, 5);
    ctx.fillRect(19 - rec, -3.8, 5, 1.8);
    ctx.fillStyle = "#8be3ee"; ctx.fillRect(21 - rec, -4, 2, 1);
    ctx.fillStyle = "#c4d4d2"; ctx.fillRect(26 - rec, -1.2, 7, 2.4);
    ctx.fillStyle = "#192831"; ctx.fillRect(32 - rec, -2, 3, 4);

    // 从上方仍能看到头顶、帽檐和侧脸
    ctx.fillStyle = ghost ? "#6b9296" : "#192a35";
    ctx.beginPath(); ctx.arc(3, 0, 6.6, 0, TAU); ctx.fill();
    ctx.fillStyle = ghost ? "#c8d2c9" : "#d9b18f";
    ctx.beginPath(); ctx.arc(5.8, 0, 4, -1.05, 1.05); ctx.fill();
    ctx.fillStyle = ghost ? "#466d75" : "#264550";
    ctx.beginPath(); ctx.arc(2.7, 0, 6.6, Math.PI * 0.45, Math.PI * 1.55); ctx.fill();
    ctx.strokeStyle = "#96d9df"; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(6, -5); ctx.lineTo(9, -3); ctx.stroke();

    if (recoil > 0.55 && !ghost) {
      ctx.globalCompositeOperation = "lighter";
      const g = ctx.createRadialGradient(36 - rec, 0, 0, 36 - rec, 0, 16);
      g.addColorStop(0, "rgba(255,245,192,.9)"); g.addColorStop(0.25, "rgba(255,185,87,.55)"); g.addColorStop(1, "rgba(255,145,50,0)");
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(36 - rec, 0, 16, 0, TAU); ctx.fill();
      ctx.fillStyle = "#fff3c2";
      ctx.beginPath(); ctx.moveTo(33 - rec, -2.5); ctx.lineTo(43 - rec, 0); ctx.lineTo(33 - rec, 2.5); ctx.lineTo(36 - rec, 0); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }

  function drawPlayerWorld() {
    const p = player;
    const moving = Math.hypot(p.mvx, p.mvy) > 20;
    const gg = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, 100);
    gg.addColorStop(0, "rgba(114,212,225,.13)"); gg.addColorStop(1, "rgba(114,212,225,0)");
    ctx.fillStyle = gg; ctx.beginPath(); ctx.arc(p.x, p.y, 100, 0, TAU); ctx.fill();

    if (p.dash > 0) {
      for (let i = 1; i <= 3; i++) drawHero(p.x - p.mvx * i * 0.018, p.y - p.mvy * i * 0.018, 1.75, p.aim, p.walkPhase, 0, 0.2 / i, true);
    }
    ctx.fillStyle = "rgba(0,0,0,.42)";
    ctx.beginPath(); ctx.ellipse(p.x + 3, p.y + 7, 20, 13, 0, 0, TAU); ctx.fill();

    const blink = p.invuln > 0 && p.dash <= 0 && Math.floor(p.invuln * 20) % 2 === 0;
    drawHero(p.x, p.y, 1.75, p.aim, moving ? p.walkPhase : p.breath * 1.5, p.recoil, blink ? 0.45 : 1);

    if (p.hurt > 0) {
      ctx.globalCompositeOperation = "lighter";
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, 40);
      g.addColorStop(0, `rgba(255,80,50,${p.hurt})`); g.addColorStop(1, "rgba(255,60,30,0)");
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, 40, 0, TAU); ctx.fill();
      ctx.globalCompositeOperation = "source-over";
    }
  }

  function drawBullets() {
    for (const b of bullets) {
      const sp = Math.hypot(b.vx, b.vy) || 1;
      ctx.strokeStyle = b.crit ? "#ffe08a" : COL.bullet;
      ctx.lineWidth = b.r * 1.4;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(b.x, b.y);
      ctx.lineTo(b.x - (b.vx / sp) * 14, b.y - (b.vy / sp) * 14);
      ctx.stroke();
      ctx.fillStyle = "#fff6df";
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r * 0.55, 0, TAU);
      ctx.fill();
    }
    for (const b of ebullets) {
      ctx.beginPath();
      ctx.fillStyle = "rgba(255,120,170,.22)";
      ctx.arc(b.x, b.y, b.r * 2.1, 0, TAU);
      ctx.fill();
      ctx.beginPath();
      ctx.fillStyle = "#ffb0c8";
      ctx.arc(b.x, b.y, b.r, 0, TAU);
      ctx.fill();
    }
  }

  function drawGems() {
    for (const g of gems) {
      const s = g.r * (1 + Math.sin(g.phase) * 0.12);
      ctx.save();
      ctx.translate(g.x, g.y);
      ctx.rotate(g.phase * 0.5);
      ctx.beginPath();
      ctx.moveTo(0, -s); ctx.lineTo(s * 0.72, 0); ctx.lineTo(0, s); ctx.lineTo(-s * 0.72, 0);
      ctx.closePath();
      ctx.fillStyle = "rgba(255,224,138,.26)";
      ctx.fill();
      ctx.fillStyle = COL.gem;
      ctx.beginPath();
      ctx.moveTo(0, -s * 0.7); ctx.lineTo(s * 0.5, 0); ctx.lineTo(0, s * 0.7); ctx.lineTo(-s * 0.5, 0);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  function drawEnemyFigure(e) {
    const s = e.boss ? 2.1 : e.type === "elite" ? 1.48 : 1.13;
    const sc = s * (e.spawnT > 0 ? 1 - e.spawnT / 0.42 * 0.4 : 1);
    const phase = e.t * (e.type === "fast" ? 15 : 8) + e.wob;
    ctx.save();
    ctx.rotate(e.ang);
    ctx.scale(sc, sc);
    if (e.spawnT > 0) ctx.globalAlpha = 1 - e.spawnT / 0.42;

    // 地面接触影与独立双脚
    for (const side of [-1, 1]) {
      const step = Math.sin(phase) * side * 3;
      ctx.fillStyle = e.hitT > 0 ? "#f4e8df" : "#19242a";
      ctx.beginPath(); ctx.ellipse(-4 + step, side * 6, 5, 3.3, 0, 0, TAU); ctx.fill();
    }

    if (e.type === "fast") {
      ctx.fillStyle = e.hitT > 0 ? "#fff4dc" : "#78603a";
      ctx.beginPath(); ctx.moveTo(-11, -7); ctx.lineTo(8, -5); ctx.lineTo(12, 0); ctx.lineTo(8, 5); ctx.lineTo(-11, 7); ctx.lineTo(-6, 0); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = "#efc976"; ctx.lineWidth = 1.4; ctx.stroke();
      ctx.fillStyle = "#2c3437"; ctx.beginPath(); ctx.arc(4, 0, 5.2, 0, TAU); ctx.fill();
      ctx.fillStyle = "#ffe8a1"; ctx.fillRect(5, -3, 4, 6);
      ctx.strokeStyle = "#c4a668"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(-7, -5); ctx.lineTo(-15, -10); ctx.moveTo(-7, 5); ctx.lineTo(-15, 10); ctx.stroke();
    } else {
      const armor = e.type === "ranged" ? "#4d3b65" : e.boss ? "#6c2935" : e.type === "elite" ? "#733d48" : "#70423d";
      const cloth = e.type === "ranged" ? "#302943" : "#372d32";
      ctx.fillStyle = e.hitT > 0 ? "#fff0e4" : cloth;
      ctx.beginPath(); ctx.moveTo(-9, -8); ctx.lineTo(6, -9); ctx.lineTo(9, -5); ctx.lineTo(9, 5); ctx.lineTo(5, 9); ctx.lineTo(-9, 7); ctx.closePath(); ctx.fill();
      ctx.fillStyle = e.hitT > 0 ? "#ffffff" : armor;
      roundRect(-4, -8, 11, 16, 3); ctx.fill();
      ctx.strokeStyle = e.color; ctx.lineWidth = 1.2; ctx.stroke();
      ctx.fillStyle = e.color; ctx.fillRect(-1, -6, 2, 12);
      // 肩甲与头罩
      ctx.fillStyle = e.hitT > 0 ? "#fff" : armor;
      ctx.beginPath(); ctx.ellipse(2, -9, 4, 2.8, 0, 0, TAU); ctx.ellipse(2, 9, 4, 2.8, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = "#1a2028"; ctx.beginPath(); ctx.arc(5, 0, e.boss ? 6 : 5.6, 0, TAU); ctx.fill();
      ctx.fillStyle = e.color;
      ctx.shadowColor = e.color; ctx.shadowBlur = e.boss ? 9 : 5;
      ctx.fillRect(6, -3.5, 3, 7); ctx.shadowBlur = 0;

      if (e.type === "ranged") {
        ctx.strokeStyle = "#6a5581"; ctx.lineWidth = 3.5;
        ctx.beginPath(); ctx.moveTo(3, -7); ctx.lineTo(12, -3); ctx.moveTo(3, 7); ctx.lineTo(12, 3); ctx.stroke();
        ctx.fillStyle = "#19212c"; ctx.fillRect(9, -2, 14, 4);
        ctx.fillStyle = "#d1b0f0"; ctx.fillRect(19, -1, 5, 2);
        if (e.shootWarn > 0) {
          ctx.fillStyle = "#ead3ff"; ctx.beginPath(); ctx.arc(24, 0, 2 + Math.sin(time * 30), 0, TAU); ctx.fill();
        }
      } else {
        ctx.strokeStyle = e.hitT > 0 ? "#fff" : "#81564d"; ctx.lineWidth = e.boss ? 5 : 3.5; ctx.lineCap = "round";
        ctx.beginPath(); ctx.moveTo(2, -8); ctx.lineTo(11, -7); ctx.moveTo(2, 8); ctx.lineTo(11, 7); ctx.stroke();
        if (e.boss || e.type === "elite") {
          ctx.fillStyle = "#2a2227"; ctx.fillRect(-12, -7, 4, 14);
          ctx.strokeStyle = "#eab37b"; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(-8, -10); ctx.lineTo(5, -11); ctx.moveTo(-8, 10); ctx.lineTo(5, 11); ctx.stroke();
        }
      }
    }
    ctx.restore();
  }

  function drawEnemies() {
    for (const e of enemies) {
      if (offCamera(e.x, e.y, 110)) continue;
      ctx.save();
      ctx.translate(e.x, e.y);

      if (e.spawnT > 0) {
        const t = 1 - e.spawnT / 0.42;
        ctx.strokeStyle = hexA(e.color, 0.3 + t * 0.6); ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(0, 0, e.r * (2.4 - t), 0, TAU); ctx.stroke();
      }
      ctx.fillStyle = "rgba(0,0,0,.4)";
      ctx.beginPath(); ctx.ellipse(3, 7, e.r * 1.15, e.r * 0.72, 0, 0, TAU); ctx.fill();
      drawEnemyFigure(e);

      if (e.shootWarn > 0) {
        const a = 1 - e.shootWarn / 0.58;
        ctx.save(); ctx.rotate(e.telegraph);
        ctx.strokeStyle = `rgba(221,182,255,${0.2 + a * 0.55})`; ctx.lineWidth = 1.4;
        ctx.setLineDash([9, 9]); ctx.beginPath(); ctx.moveTo(20, 0); ctx.lineTo(480, 0); ctx.stroke(); ctx.setLineDash([]);
        ctx.restore();
      }
      if (e.chargeWarn > 0) {
        ctx.save(); ctx.rotate(e.chargeAng);
        ctx.fillStyle = "rgba(255,88,73,.11)";
        ctx.beginPath(); ctx.moveTo(0, -e.r); ctx.lineTo(430, -e.r * 0.8); ctx.lineTo(430, e.r * 0.8); ctx.lineTo(0, e.r); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = "rgba(255,135,102,.7)"; ctx.lineWidth = 2;
        ctx.setLineDash([14, 10]); ctx.strokeRect(30, -e.r * 0.8, 350, e.r * 1.6); ctx.setLineDash([]);
        ctx.restore();
      }
      ctx.restore();

      if (!(e.type === "elite" || e.boss) && e.hp < e.maxHp) {
        const w = e.r * 2.2;
        ctx.fillStyle = "rgba(4,12,16,.75)"; ctx.fillRect(e.x - w / 2, e.y - e.r - 13, w, 4);
        ctx.fillStyle = e.color; ctx.fillRect(e.x - w / 2 + 1, e.y - e.r - 12, (w - 2) * Math.max(0, e.hp / e.maxHp), 2);
      }
    }
  }

  function drawParticles() {
    for (const p of parts) {
      const a = Math.max(0, p.life / p.max);
      ctx.globalAlpha = p.kind === "mist" ? a * 0.3 : a;
      if (p.kind === "mist") {
        ctx.fillStyle = p.color;
        ctx.beginPath(); ctx.ellipse(p.x, p.y, p.r * (2 - a), p.r * 0.65 * (2 - a), p.rot, 0, TAU); ctx.fill();
      } else {
        ctx.globalCompositeOperation = "lighter";
        ctx.strokeStyle = p.color; ctx.lineWidth = p.r * a; ctx.lineCap = "round";
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - p.vx * 0.025, p.y - p.vy * 0.025); ctx.stroke();
        ctx.globalCompositeOperation = "source-over";
      }
    }
    ctx.globalAlpha = 1;
    for (const r of rings) {
      const t = 1 - r.life / r.max;
      ctx.globalAlpha = (1 - t) * 0.8;
      ctx.strokeStyle = r.color; ctx.lineWidth = r.width * (1 - t * 0.7);
      ctx.beginPath(); ctx.arc(r.x, r.y, r.radius * (0.65 + t * 1.5), 0, TAU); ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  function drawNums() {
    ctx.textAlign = "center";
    for (const n of nums) {
      const a = Math.max(0, n.life / n.max);
      ctx.globalAlpha = a;
      ctx.fillStyle = n.crit ? "#ffe08a" : "#fff2e2";
      ctx.font = `${n.crit ? 700 : 600} ${n.crit ? 17 : 13}px Inter, "PingFang SC", sans-serif`;
      ctx.fillText(n.text, n.x, n.y);
    }
    ctx.globalAlpha = 1;
  }

  function hexA(hex, a) {
    const h = hex.replace("#", "");
    const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  }

  function drawBossBar() {
    const boss = enemies.find((e) => e.boss);
    if (!boss) return;
    const w = Math.min(420, W * 0.6), x = (W - w) / 2, y = 96;
    ctx.fillStyle = "rgba(0,0,0,.45)";
    roundRect(x - 2, y - 2, w + 4, 12, 7); ctx.fill();
    ctx.fillStyle = "rgba(255,90,114,.9)";
    roundRect(x, y, w * Math.max(0, boss.hp / boss.maxHp), 8, 4); ctx.fill();
    ctx.fillStyle = "rgba(255,220,200,.8)";
    ctx.font = '600 10px Inter, "PingFang SC", sans-serif';
    ctx.textAlign = "center";
    ctx.fillText("偷电车的保安", W / 2, y - 8);
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  /* ── 小地图 ──────────────────────────────────────────── */
  function drawMinimap() {
    const R = isTouch ? 40 : 52;
    const cx = W - R - (isTouch ? 14 : 20);
    const cy = H - R - (isTouch ? 92 : 22);
    const scale = R / 2600;   // 半径 2600 世界单位

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, TAU);
    ctx.fillStyle = "rgba(20,10,6,.72)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255,190,140,.28)";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R - 2, 0, TAU);
    ctx.clip();

    // 网格（按区块）
    ctx.strokeStyle = "rgba(255,190,140,.12)";
    ctx.lineWidth = 1;
    const gs = Math.max(14, 512 * scale);
    const offX = (cx - cam.x * scale) % gs;
    const offY = (cy - cam.y * scale) % gs;
    for (let x = offX - gs; x < cx + R; x += gs) {
      ctx.beginPath(); ctx.moveTo(x, cy - R); ctx.lineTo(x, cy + R); ctx.stroke();
    }
    for (let y = offY - gs; y < cy + R; y += gs) {
      ctx.beginPath(); ctx.moveTo(cx - R, y); ctx.lineTo(cx + R, y); ctx.stroke();
    }

    // 敌人
    for (const e of enemies) {
      const dx = (e.x - cam.x) * scale;
      const dy = (e.y - cam.y) * scale;
      if (dx * dx + dy * dy > (R - 4) ** 2) continue;
      ctx.fillStyle = e.boss ? "#ff5a72" : "rgba(255,140,100,.85)";
      ctx.beginPath();
      ctx.arc(cx + dx, cy + dy, e.boss ? 3.4 : 1.8, 0, TAU);
      ctx.fill();
    }

    // 玩家
    ctx.fillStyle = "#c9f2ff";
    ctx.beginPath();
    ctx.arc(cx, cy, 3, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = "rgba(201,242,255,.5)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, 6, 0, TAU);
    ctx.stroke();

    ctx.restore();

    // 坐标
    ctx.fillStyle = "rgba(255,220,190,.75)";
    ctx.font = '600 9px Inter, "PingFang SC", sans-serif';
    ctx.textAlign = "center";
    ctx.fillText(`${Math.round(player.x)} , ${Math.round(player.y)}`, cx, cy + R + 12);
    ctx.restore();
  }

  /* ── HUD ─────────────────────────────────────────────── */
  function updateHud() {
    const hpPct = Math.max(0, player.hp / player.maxHp);
    el.hpFill.style.width = (hpPct * 100).toFixed(1) + "%";
    el.hpText.textContent = `${Math.ceil(player.hp)} / ${player.maxHp}`;
    el.lvlText.textContent = "Lv." + level + " · " + Math.floor(xp) + "/" + xpNeed;

    const left = Math.max(0, CFG.total - time);
    el.timer.textContent = fmtTime(left);
    el.timer.classList.toggle("is-urgent", left < 20 && !bossSpawned);

    el.score.textContent = String(score);
    el.xpFill.style.width = Math.min(100, (xp / xpNeed) * 100).toFixed(1) + "%";
    if (el.coord) el.coord.textContent = `${Math.round(player.x)} , ${Math.round(player.y)}`;
    const dashBtn = $("dashBtn");
    if (dashBtn) {
      dashBtn.classList.toggle("is-cooling", player.dashCd > 0);
      dashBtn.style.setProperty("--ready", `${(1 - player.dashCd / DASH_CD) * 100}%`);
    }
  }

  function fmtTime(s) {
    s = Math.max(0, Math.floor(s));
    return String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
  }

  function toast(text, ms = 1600) {
    el.toast.textContent = text;
    el.toast.classList.add("is-on");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.toast.classList.remove("is-on"), ms);
  }

  /* ── 经验 / 升级 ─────────────────────────────────────── */
  function gainXp(v) {
    if (state !== "playing" && state !== "upgrade") return;
    xp += v;
    while (xp >= xpNeed) {
      xp -= xpNeed;
      level++;
      xpNeed = Math.round(6 + level * 4.4);
      pendingLevels++;
    }
    if (pendingLevels > 0 && state === "playing") openUpgrade();
  }

  let offered = [];

  function openUpgrade() {
    state = "upgrade";
    keys.clear();
    const pool = UPGRADES.filter((u) => u.lvl < u.max);
    if (!pool.length) { closeUpgrade(); return; }
    offered = pool.slice().sort(() => Math.random() - 0.5).slice(0, 3);

    el.cards.innerHTML = "";
    offered.forEach((u, i) => {
      const card = document.createElement("button");
      card.className = "card";
      card.type = "button";
      card.innerHTML = `<span class="card__key">${i + 1}</span>
        <span class="card__lvl">Lv.${u.lvl} → Lv.${u.lvl + 1}</span>
        <span class="card__name">${u.name}</span>
        <span class="card__desc">${u.desc}</span>`;
      card.addEventListener("click", () => chooseUpgrade(i));
      el.cards.appendChild(card);
    });
    el.upgrade.classList.add("is-open");
  }

  function chooseUpgrade(i) {
    if (state !== "upgrade") return;
    const u = offered[i];
    if (!u) return;
    u.apply();
    u.lvl++;
    pendingLevels--;
    el.upgrade.classList.remove("is-open");
    offered = [];
    if (pendingLevels > 0) openUpgrade();
    else { state = "playing"; last = performance.now(); }
  }

  function closeUpgrade() {
    el.upgrade.classList.remove("is-open");
    pendingLevels = 0;
    state = "playing";
    last = performance.now();
  }

  /* ── 流程 ────────────────────────────────────────────── */
  let last = 0, raf = 0;

  function loop(ts) {
    const dt = Math.min((ts - last) / 1000 || 0, 0.05);
    last = ts;
    if (state === "playing") {
      update(dt);
      updateHud();
    } else if (state === "tutorial") {
      time += dt * 0.15;
    }
    render();
    raf = requestAnimationFrame(loop);
  }

  function reset() {
    time = 0; kills = 0; score = 0; level = 1; xp = 0; xpNeed = 6; badSpawns = 0;
    pendingLevels = 0; bossSpawned = false; shake = 0; spawnTimer = 0.8;

    pools.bullet.clear(); pools.ebullet.clear(); pools.enemy.clear();
    pools.gem.clear(); pools.num.clear(); pools.part.clear();
    chunks.clear();

    player.x = 0; player.y = 0;
    player.mvx = 0; player.mvy = 0;
    player.hp = 100; player.maxHp = 100;
    player.speed = 215;
    player.damage = 12;
    player.fireInterval = 0.55; player.fireTimer = 0;
    player.bulletSpeed = 560;
    player.bulletCount = 1; player.pierce = 0; player.bounce = 0;
    player.crit = 0.05; player.critMult = 2;
    player.pickup = 190; player.aoe = 0; player.regen = 0;
    player.invuln = 0; player.hurt = 0; player.trail = [];
    player.dash = 0; player.dashCd = 0; player.dashId = 0; player.stepT = 0;
    dashRequested = false; rings.length = 0; hitStop = 0; hurtFlash = 0;

    cam.x = 0; cam.y = 0;
    updateChunks();

    UPGRADES.forEach((u) => { u.lvl = 0; });

    el.timerHint.textContent = "撑到 00:00";
    el.upgrade.classList.remove("is-open");
    el.pause.classList.remove("is-open");
    el.result.classList.remove("is-open");
    updateHud();
  }

  function startGame() {
    initAudio();
    reset();
    state = "playing";
    last = performance.now();
    el.tutorial.classList.remove("is-open");
    el.tutorial2.classList.remove("is-open");
    toast("活下来 · 自动开火", 2000);
  }

  function togglePause() {
    if (state === "playing") {
      state = "paused";
      el.pause.classList.add("is-open");
    } else if (state === "paused") {
      state = "playing";
      last = performance.now();
      el.pause.classList.remove("is-open");
    }
  }

  function endGame(won) {
    if (state === "over") return;
    state = "over";
    const bonus = won ? 500 : 0;
    score = Math.round(score + bonus);

    el.resultKicker.textContent = won ? "YOU WIN" : "GAME OVER";
    el.resultTitle.textContent = won ? "电车到手了" : "被留下了";
    el.rScore.textContent = String(score);
    el.rTime.textContent = fmtTime(time);
    el.rKills.textContent = String(kills);
    el.rLevel.textContent = String(level);
    el.rNote.textContent = won
      ? (bossSpawned ? "你解决了保安，顺手把车开走了。" : "你撑到了最后，电车已经停在站台。")
      : "再来一局。地图是无限生成的，每次走的路都不一样。";
    el.result.classList.add("is-open");
    el.upgrade.classList.remove("is-open");
    el.pause.classList.remove("is-open");
  }

  function restart() {
    initAudio();
    reset();
    state = "playing";
    last = performance.now();
  }

  /* ── 事件 ────────────────────────────────────────────── */
  $("tutNext").addEventListener("click", () => {
    el.tutorial.classList.remove("is-open");
    el.tutorial2.classList.add("is-open");
  });
  const skipTut = () => startGame();
  $("tutSkip").addEventListener("click", skipTut);
  $("tutSkip2").addEventListener("click", skipTut);
  $("tutStart").addEventListener("click", skipTut);

  $("pauseBtn").addEventListener("click", togglePause);
  $("resumeBtn").addEventListener("click", togglePause);
  $("restartBtn").addEventListener("click", restart);
  $("againBtn").addEventListener("click", restart);
  const dashBtn = $("dashBtn");
  if (dashBtn) dashBtn.addEventListener("pointerdown", (e) => { e.preventDefault(); initAudio(); doDash(); });

  addEventListener("resize", resize);
  addEventListener("orientationchange", () => setTimeout(resize, 200));

  /* ── 启动 ────────────────────────────────────────────── */
  resize();
  cam.x = 0; cam.y = 0;
  updateChunks();
  updateHud();
  last = performance.now();
  raf = requestAnimationFrame(loop);

  /* ── 调试 ────────────────────────────────────────────── */
  window.__tram = {
    get state() { return state; },
    get time() { return time; },
    get kills() { return kills; },
    get level() { return level; },
    get enemies() { return enemies; },
    get player() { return player; },
    get cam() { return cam; },
    get score() { return score; },
    get badSpawns() { return badSpawns; },
    get chunks() { return chunks; },
    get counts() {
      return {
        chunks: chunks.size,
        enemies: pools.enemy.size, freeEnemies: pools.enemy.pooled,
        bullets: pools.bullet.size, gems: pools.gem.size,
        parts: pools.part.size, nums: pools.num.size,
      };
    },
    start: startGame,
    restart,
    setTime(t) { time = t; },
    spawn(type, n = 1) { for (let i = 0; i < n; i++) spawnEnemy(type); },
    teleport(x, y) { player.x = x; player.y = y; cam.x = x; cam.y = y; updateChunks(); },
    hurt(n) { hurtPlayer(n); },
    xp(n) { gainXp(n); },
    choose(i) { chooseUpgrade(i); },
    get offered() { return offered.map((u) => u.id); },
    step(dirX, dirY) { player.x += dirX; player.y += dirY; },
    dash: doDash,
    spawnAt(type, x, y) { return spawnEnemy(type, x, y); },
    chunkAt(cx, cy) { return getChunk(cx, cy); },
    // 加速模拟：不渲染，只跑逻辑，用来验内存/池/区块回收
    simulate(sec, dx = 1, dy = 0) {
      const n = Math.round(sec * 60);
      const stepX = (dx * player.speed) / 60;
      const stepY = (dy * player.speed) / 60;
      let guard = 0;
      for (let i = 0; i < n; i++) {
        player.x += stepX;
        player.y += stepY;
        update(1 / 60);
        guard = 0;
        while (state === "upgrade" && guard++ < 30) chooseUpgrade(0);
        if (state === "over") break;
      }
      return {
        x: Math.round(player.x), y: Math.round(player.y),
        chunks: chunks.size,
        enemies: pools.enemy.size, freeEnemies: pools.enemy.pooled,
        bullets: pools.bullet.size, ebullets: pools.ebullet.size,
        gems: pools.gem.size, parts: pools.part.size, nums: pools.num.size,
        kills, level,
      };
    },
    togglePause,
  };
})();
