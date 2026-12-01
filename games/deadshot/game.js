/* ============================================================
   零点 · ZERO POINT
   第一人称射击 · 射线投射场景
   —— 动态枪口光照 / 粒子 / 泛光 / 程序化音效 ——
   ============================================================ */
(() => {
  "use strict";

  /* ── DOM ─────────────────────────────────────────────── */
  const cv = document.getElementById("cv");
  const ctx = cv.getContext("2d", { alpha: false });
  const $ = (id) => document.getElementById(id);
  const stage = $("stage");

  const el = {
    hpFill: $("hpFill"), hpNum: $("hpNum"), wave: $("waveText"),
    kills: $("kills"), score: $("score"),
    ammoBox: $("ammoBox"), ammoNum: $("ammoNum"),
    reload: $("reloadBar"), feed: $("feed"),
    cross: $("cross"), hitmark: $("hitmark"),
    vignette: $("vignette"), flash: $("flash"),
    tutorial: $("tutorial"), tutorial2: $("tutorial2"),
    pause: $("pause"), result: $("result"),
    rKills: $("rKills"), rScore: $("rScore"), rWave: $("rWave"), rAcc: $("rAcc"),
    rNote: $("rNote"), resultKicker: $("resultKicker"), resultTitle: $("resultTitle"),
  };

  const isTouch = matchMedia("(pointer: coarse)").matches;
  if (isTouch) stage.classList.add("is-touch");

  /* ── 画布 ────────────────────────────────────────────── */
  let W = 0, H = 0, DPR = 1;
  let bloom = null, bctx = null;
  let grain = null;

  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    cv.width = Math.round(W * DPR);
    cv.height = Math.round(H * DPR);
    cv.style.width = W + "px";
    cv.style.height = H + "px";
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);

    bloom = document.createElement("canvas");
    bloom.width = Math.max(2, Math.round(W / 3));
    bloom.height = Math.max(2, Math.round(H / 3));
    bctx = bloom.getContext("2d");

    buildGrain();
  }

  function buildGrain() {
    grain = document.createElement("canvas");
    grain.width = grain.height = 128;
    const g = grain.getContext("2d");
    const img = g.createImageData(128, 128);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = 128 + (Math.random() * 60 - 30);
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  }

  /* ── 地图 ────────────────────────────────────────────── */
  const MW = 24, MH = 24;
  const MAP = new Uint8Array(MW * MH);
  const idx = (x, y) => y * MW + x;
  const at = (x, y) => (x < 0 || y < 0 || x >= MW || y >= MH ? 1 : MAP[idx(x, y)]);

  function buildMap() {
    MAP.fill(0);
    for (let x = 0; x < MW; x++) { MAP[idx(x, 0)] = 1; MAP[idx(x, MH - 1)] = 1; }
    for (let y = 0; y < MH; y++) { MAP[idx(0, y)] = 1; MAP[idx(MW - 1, y)] = 1; }

    const rect = (x0, y0, x1, y1, t) => {
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) MAP[idx(x, y)] = t;
    };
    // 四角金属柱
    rect(3, 3, 4, 4, 2);
    rect(19, 3, 20, 4, 2);
    rect(3, 19, 4, 20, 2);
    rect(19, 19, 20, 20, 2);
    // 中央砖块
    rect(11, 11, 12, 12, 3);
    // 四段矮墙
    rect(6, 7, 9, 7, 1);
    rect(14, 7, 17, 7, 1);
    rect(6, 16, 9, 16, 1);
    rect(14, 16, 17, 16, 1);
  }
  buildMap();

  const WALL_COL = {
    1: [76, 84, 98],    // 混凝土
    2: [58, 78, 104],   // 金属
    3: [104, 70, 58],   // 砖
  };

  /* ── 灯 ──────────────────────────────────────────────── */
  const lamps = [
    { x: 6.5, y: 11.5, p: 1.35, c: [255, 176, 96] },
    { x: 17.5, y: 11.5, p: 1.35, c: [255, 176, 96] },
    { x: 11.5, y: 6.5, p: 1.0, c: [255, 196, 120] },
    { x: 11.5, y: 17.5, p: 1.0, c: [255, 196, 120] },
    { x: 12.5, y: 12.5, p: 0.9, c: [255, 120, 90] },
  ];

  /* ── 玩家 ────────────────────────────────────────────── */
  const P = {
    x: 12.5, y: 19.5,
    dir: -Math.PI / 2,
    pitch: 0,
    hp: 100, maxHp: 100,
    mag: 30, magSize: 30,
    reloading: 0,
    fireCd: 0,
    recoil: 0,
    bob: 0,
    hurt: 0,
    dead: false,
  };

  /* ── 状态 ────────────────────────────────────────────── */
  let state = "tutorial";      // tutorial | playing | paused | over
  let wave = 0;
  let kills = 0;
  let score = 0;
  let shotsFired = 0;
  let shotsHit = 0;
  let muzzle = 0;
  let shakeAmt = 0;
  let time = 0;
  let combo = 0, comboT = 0;
  let spawnQueue = 0;
  let waveDelay = 0;

  const enemies = [];
  const projectiles = [];
  const pickups = [];
  const particles = [];
  const tracers = [];
  const decals = [];
  const depth = new Float32Array(4096);
  const dust = [];
  function initDust() {
    dust.length = 0;
    for (let i = 0; i < 70; i++) {
      dust.push({
        x: rand(1.5, MW - 1.5), y: rand(1.5, MH - 1.5), z: rand(0.15, 2.0),
        ph: rand(0, TAU), sp: rand(0.2, 0.9), size: rand(0.008, 0.022),
      });
    }
  }

  /* ── 精灵预渲染 ──────────────────────────────────────── */
  const SPR = { w: 96, h: 192 };

  function makeSprite(type, flash) {
    const c = document.createElement("canvas");
    c.width = SPR.w;
    c.height = SPR.h;
    const g = c.getContext("2d");
    const body = flash ? "#ffffff" : type === "shooter" ? "#2c3a52" : "#3a2a34";
    const plate = flash ? "#ffffff" : type === "shooter" ? "#43587a" : "#523a48";
    const visor = flash ? "#ffffff" : type === "shooter" ? "#8fe8ff" : "#ff5a4a";

    g.clearRect(0, 0, SPR.w, SPR.h);

    // 腿
    g.fillStyle = body;
    g.fillRect(32, 130, 12, 52);
    g.fillRect(52, 130, 12, 52);
    g.fillStyle = flash ? "#fff" : "#1a1f2a";
    g.fillRect(30, 176, 16, 10);
    g.fillRect(50, 176, 16, 10);

    // 躯干
    g.fillStyle = body;
    g.beginPath();
    g.moveTo(28, 62);
    g.lineTo(68, 62);
    g.lineTo(64, 134);
    g.lineTo(32, 134);
    g.closePath();
    g.fill();

    // 胸甲
    g.fillStyle = plate;
    g.fillRect(34, 78, 28, 34);
    g.fillStyle = flash ? "#fff" : "rgba(0,0,0,.35)";
    g.fillRect(34, 104, 28, 6);

    // 肩
    g.fillStyle = plate;
    g.beginPath();
    g.ellipse(26, 70, 12, 10, 0, 0, Math.PI * 2);
    g.fill();
    g.beginPath();
    g.ellipse(70, 70, 12, 10, 0, 0, Math.PI * 2);
    g.fill();

    // 手臂
    g.strokeStyle = body;
    g.lineWidth = 11;
    g.lineCap = "round";
    g.beginPath();
    g.moveTo(26, 76);
    g.lineTo(22, 118);
    g.moveTo(70, 76);
    g.lineTo(76, 110);
    g.stroke();

    // 头
    g.fillStyle = flash ? "#fff" : "#20262f";
    g.beginPath();
    g.arc(48, 46, 20, 0, Math.PI * 2);
    g.fill();

    // 面罩
    g.fillStyle = visor;
    g.shadowColor = visor;
    g.shadowBlur = 18;
    g.beginPath();
    g.roundRect ? g.roundRect(33, 40, 30, 11, 4) : g.rect(33, 40, 30, 11);
    g.fill();
    g.shadowBlur = 0;

    // 枪手武器
    if (type === "shooter") {
      g.fillStyle = flash ? "#fff" : "#1b2230";
      g.fillRect(64, 92, 26, 9);
      g.fillRect(84, 96, 8, 16);
      g.fillStyle = visor;
      g.fillRect(78, 94, 4, 5);
    } else {
      // 冲锋兵：手爪
      g.fillStyle = flash ? "#fff" : "#c8ccd8";
      g.fillRect(70, 108, 14, 5);
      g.fillRect(72, 114, 12, 4);
    }

    // 高光边缘
    g.strokeStyle = flash ? "#fff" : "rgba(150,190,255,.35)";
    g.lineWidth = 1.6;
    g.beginPath();
    g.moveTo(28, 62);
    g.lineTo(64, 134);
    g.stroke();

    return c;
  }

  const spriteCache = {
    runner: [makeSprite("runner", false), makeSprite("runner", true)],
    shooter: [makeSprite("shooter", false), makeSprite("shooter", true)],
  };

  /* ── 音效（WebAudio 合成，无音频文件） ───────────────── */
  let actx = null, noiseBuf = null;

  function initAudio() {
    if (actx) return;
    try {
      actx = new (window.AudioContext || window.webkitAudioContext)();
      const len = actx.sampleRate * 0.6;
      noiseBuf = actx.createBuffer(1, len, actx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    } catch (e) { actx = null; }
  }

  function playNoise(dur, freq, q, gain, type = "bandpass") {
    if (!actx) return;
    const src = actx.createBufferSource();
    src.buffer = noiseBuf;
    const f = actx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = actx.createGain();
    const t = actx.currentTime;
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(actx.destination);
    src.start(t); src.stop(t + dur);
  }

  function sfxShot() {
    playNoise(0.16, 1400, 0.7, 0.28);
    playNoise(0.28, 220, 0.9, 0.18, "lowpass");
  }
  function sfxHit() { playNoise(0.08, 2600, 1.2, 0.12); }
  function sfxKill() { playNoise(0.32, 180, 1.1, 0.2, "lowpass"); }
  function sfxHurt() { playNoise(0.25, 320, 0.8, 0.22, "lowpass"); }
  function sfxReload() { playNoise(0.07, 900, 2, 0.12); }

  /* ── 输入 ────────────────────────────────────────────── */
  const keys = new Set();
  const stick = { x: 0, y: 0 };
  const look = { dx: 0, dy: 0 };
  let firing = false;
  let locked = false;

  addEventListener("keydown", (e) => {
    const k = e.key.toLowerCase();
    keys.add(k);
    if (k === "r") startReload();
    if (k === "escape") togglePause();
    if (k === " ") e.preventDefault();
  });
  addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));
  addEventListener("blur", () => { keys.clear(); firing = false; });

  cv.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    if (state !== "playing") return;
    if (!locked && !isTouch) {
      cv.requestPointerLock && cv.requestPointerLock();
      return;
    }
    firing = true;
  });
  addEventListener("mouseup", () => { firing = false; });

  document.addEventListener("pointerlockchange", () => {
    locked = document.pointerLockElement === cv;
    stage.classList.toggle("is-locked", locked);
    if (!locked && state === "playing" && !isTouch) {
      state = "paused";
      el.pause.classList.add("is-open");
    }
  });

  addEventListener("mousemove", (e) => {
    if (!locked) return;
    P.dir += e.movementX * 0.0022;
    P.pitch = clamp(P.pitch - e.movementY * 1.6, -H * 0.22, H * 0.22);
  });

  // 触屏：左摇杆 + 右半屏拖动视角
  const stickEl = $("stick"), knobEl = $("stickKnob");
  let stickId = null, sx0 = 0, sy0 = 0, sr = 1, lookId = null, lx0 = 0, ly0 = 0;

  if (stickEl) {
    stickEl.addEventListener("pointerdown", (e) => {
      const r = stickEl.getBoundingClientRect();
      sx0 = r.left + r.width / 2;
      sy0 = r.top + r.height / 2;
      sr = r.width * 0.42;
      stickId = e.pointerId;
      stickEl.setPointerCapture(e.pointerId);
      stickMove(e);
    });
    stickEl.addEventListener("pointermove", (e) => { if (e.pointerId === stickId) stickMove(e); });
    const end = (e) => {
      if (e.pointerId !== stickId) return;
      stickId = null; stick.x = 0; stick.y = 0;
      knobEl.style.transform = "translate(0,0)";
    };
    stickEl.addEventListener("pointerup", end);
    stickEl.addEventListener("pointercancel", end);
  }

  function stickMove(e) {
    let dx = e.clientX - sx0, dy = e.clientY - sy0;
    const d = Math.hypot(dx, dy) || 1;
    const k = Math.min(d, sr) / d;
    dx *= k; dy *= k;
    knobEl.style.transform = `translate(${dx}px, ${dy}px)`;
    stick.x = dx / sr;
    stick.y = dy / sr;
  }

  cv.addEventListener("pointerdown", (e) => {
    if (!isTouch || state !== "playing") return;
    if (e.clientX < W * 0.4) return;
    lookId = e.pointerId;
    lx0 = e.clientX; ly0 = e.clientY;
  });
  cv.addEventListener("pointermove", (e) => {
    if (e.pointerId !== lookId) return;
    P.dir += (e.clientX - lx0) * 0.006;
    P.pitch = clamp(P.pitch + (e.clientY - ly0) * 2.2, -H * 0.22, H * 0.22);
    lx0 = e.clientX; ly0 = e.clientY;
  });
  cv.addEventListener("pointerup", (e) => { if (e.pointerId === lookId) lookId = null; });
  cv.addEventListener("pointercancel", () => { lookId = null; });

  const fireBtn = $("fireBtn");
  if (fireBtn) {
    fireBtn.addEventListener("pointerdown", (e) => { e.preventDefault(); firing = true; });
    fireBtn.addEventListener("pointerup", (e) => { e.preventDefault(); firing = false; });
    fireBtn.addEventListener("pointercancel", () => { firing = false; });
  }
  const reloadBtn = $("reloadBtn");
  if (reloadBtn) reloadBtn.addEventListener("pointerdown", (e) => { e.preventDefault(); startReload(); });

  /* ── 工具 ────────────────────────────────────────────── */
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const rand = (a, b) => a + Math.random() * (b - a);
  const TAU = Math.PI * 2;

  function wallCollide(x, y, r) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const tx = Math.floor(x + dx * r), ty = Math.floor(y + dy * r);
        if (at(tx, ty)) return true;
      }
    }
    return false;
  }

  /* ── 射击 ────────────────────────────────────────────── */
  function startReload() {
    if (state !== "playing" || P.reloading > 0 || P.mag === P.magSize) return;
    P.reloading = 1.45;
    sfxReload();
  }

  function rayCircle(ox, oy, dx, dy, cx, cy, r) {
    const ex = cx - ox, ey = cy - oy;
    const t = ex * dx + ey * dy;
    if (t < 0) return -1;
    const px = ex - dx * t, py = ey - dy * t;
    const d2 = px * px + py * py;
    if (d2 > r * r) return -1;
    return t - Math.sqrt(r * r - d2);
  }

  function castWallDist(ox, oy, dx, dy) {
    let mapX = Math.floor(ox), mapY = Math.floor(oy);
    const deltaX = Math.abs(1 / dx), deltaY = Math.abs(1 / dy);
    const stepX = dx < 0 ? -1 : 1, stepY = dy < 0 ? -1 : 1;
    let sideX = dx < 0 ? (ox - mapX) * deltaX : (mapX + 1 - ox) * deltaX;
    let sideY = dy < 0 ? (oy - mapY) * deltaY : (mapY + 1 - oy) * deltaY;
    let dist = 0;
    for (let i = 0; i < 64; i++) {
      if (sideX < sideY) { dist = sideX; sideX += deltaX; mapX += stepX; }
      else { dist = sideY; sideY += deltaY; mapY += stepY; }
      if (at(mapX, mapY)) return dist;
    }
    return 40;
  }

  function shoot() {
    if (P.reloading > 0 || P.mag <= 0) {
      if (P.mag <= 0) startReload();
      return;
    }
    P.mag--;
    P.fireCd = 0.1;
    P.recoil = Math.min(1.6, P.recoil + 0.42);
    P.pitch += 1.6;
    muzzle = 1;
    shakeAmt = Math.min(9, shakeAmt + 2.6);
    shotsFired++;

    const spread = 0.004 + P.recoil * 0.012;
    const ang = P.dir + rand(-spread, spread);
    const dx = Math.cos(ang), dy = Math.sin(ang);
    const wallD = castWallDist(P.x, P.y, dx, dy);

    let best = null, bestT = wallD;
    for (const e of enemies) {
      if (e.dead) continue;
      const t = rayCircle(P.x, P.y, dx, dy, e.x, e.y, e.r);
      if (t > 0 && t < bestT) { bestT = t; best = e; }
    }

    const hitX = P.x + dx * bestT, hitY = P.y + dy * bestT;

    if (best) {
      shotsHit++;
      const dmg = 34 + Math.random() * 14;
      best.hp -= dmg;
      best.flash = 0.12;
      best.stun = 0.15;
      best.kx += dx * 1.2; best.ky += dy * 1.2;
      sfxHit();
      hitMark(false);
      spawnBlood(hitX, hitY, bestT);
      addDamageNumber(best, dmg);
      if (best.hp <= 0) killEnemy(best);
    } else {
      spawnImpact(hitX, hitY, dx, dy);
    }

    tracers.push({ x: P.x, y: P.y, x2: hitX, y2: hitY, life: 0.06, max: 0.06 });
    for (let i = 0; i < 5; i++) {
      particles.push({
        x: P.x + dx * 0.5, y: P.y + dy * 0.5, z: 0.55,
        vx: dx * rand(2, 5) + rand(-1, 1), vy: dy * rand(2, 5) + rand(-1, 1), vz: rand(-0.4, 0.9),
        life: 0.16, max: 0.16, size: rand(0.02, 0.05), color: [255, 210, 130], glow: true,
      });
    }
    sfxShot();
    if (P.mag <= 0) setTimeout(() => { if (state === "playing") startReload(); }, 160);
  }

  function killEnemy(e) {
    e.dead = true;
    kills++;
    combo++;
    comboT = 2.4;
    const bonus = 100 + Math.min(combo, 10) * 20;
    score += bonus;
    hitMark(true);
    sfxKill();
    spawnBlood(e.x, e.y, 0, 30);
    for (let i = 0; i < 26; i++) {
      particles.push({
        x: e.x, y: e.y, z: rand(0.2, 1.1),
        vx: rand(-2.2, 2.2), vy: rand(-2.2, 2.2), vz: rand(0.2, 3),
        life: rand(0.5, 1.2), max: 1.2, size: rand(0.03, 0.07),
        color: i % 3 === 0 ? [255, 140, 90] : [180, 30, 40], glow: true,
      });
    }
    addFeed(`${e.type === "shooter" ? "枪手" : "冲锋兵"} 击倒  +${bonus}`);
    if (Math.random() < 0.35) dropPickup(e.x, e.y);
    const i = enemies.indexOf(e);
    if (i >= 0) enemies.splice(i, 1);
  }

  function hurtPlayer(d) {
    if (state !== "playing" || P.dead) return;
    P.hp -= d;
    P.hurt = 0.5;
    shakeAmt = Math.min(14, shakeAmt + 6);
    el.vignette.classList.add("is-hurt");
    sfxHurt();
    setTimeout(() => el.vignette.classList.remove("is-hurt"), 220);
    if (P.hp <= 0) { P.hp = 0; endGame(); }
  }

  /* ── 粒子 ────────────────────────────────────────────── */
  function spawnBlood(x, y, dist, n = 12) {
    const cnt = dist > 8 ? 4 : n;
    for (let i = 0; i < cnt; i++) {
      particles.push({
        x, y, z: rand(0.3, 1.0),
        vx: rand(-2.5, 2.5), vy: rand(-2.5, 2.5), vz: rand(-0.5, 2.5),
        life: rand(0.3, 0.7), max: 0.7, size: rand(0.02, 0.05),
        color: [210, 40, 50], glow: false, gravity: 6,
      });
    }
  }

  function spawnImpact(x, y, dx, dy) {
    for (let i = 0; i < 12; i++) {
      particles.push({
        x, y, z: rand(0.2, 1.2),
        vx: -dx * rand(0.5, 2) + rand(-1.5, 1.5),
        vy: -dy * rand(0.5, 2) + rand(-1.5, 1.5),
        vz: rand(0.5, 2.5),
        life: rand(0.2, 0.5), max: 0.5, size: rand(0.015, 0.04),
        color: [255, 200, 120], glow: true, gravity: 8,
      });
    }
    // 墙上的弹孔
    decals.push({ x, y, z: rand(0.4, 1.0), life: 8, max: 8 });
    if (decals.length > 40) decals.shift();
  }

  function addDamageNumber(e, dmg) {
    e.dmgNums = e.dmgNums || [];
    e.dmgNums.push({ v: Math.round(dmg), t: 0.8 });
  }

  function dropPickup(x, y) {
    const kind = Math.random() < 0.55 ? "ammo" : "med";
    pickups.push({ x, y, kind, t: 0, life: 22 });
  }

  let feedTimer = 0;
  function addFeed(text) {
    const row = document.createElement("div");
    row.className = "feed__row";
    row.textContent = text;
    el.feed.prepend(row);
    while (el.feed.children.length > 5) el.feed.lastChild.remove();
    setTimeout(() => { row.classList.add("is-out"); setTimeout(() => row.remove(), 520); }, 2400);
  }

  function hitMark(kill) {
    el.hitmark.classList.remove("is-on");
    el.hitmark.classList.toggle("is-kill", kill);
    void el.hitmark.offsetWidth;
    el.hitmark.classList.add("is-on");
  }

  /* ── 敌人 ────────────────────────────────────────────── */
  function spawnEnemy(type) {
    let x = 0, y = 0, tries = 0;
    do {
      x = rand(1.5, MW - 1.5);
      y = rand(1.5, MH - 1.5);
      tries++;
    } while ((at(Math.floor(x), Math.floor(y)) || Math.hypot(x - P.x, y - P.y) < 6) && tries < 60);
    const hp = type === "shooter" ? 70 : 55;
    enemies.push({
      type, x, y, hp: hp + wave * 6, maxHp: hp + wave * 6,
      r: 0.34, speed: type === "shooter" ? 1.5 : 2.3,
      flash: 0, stun: 0, kx: 0, ky: 0,
      atkCd: rand(0.4, 1.4), dead: false,
      dmgNums: [],
      bob: rand(0, TAU),
    });
  }

  function nextWave() {
    wave++;
    const n = 3 + wave * 2;
    spawnQueue = n;
    el.wave.textContent = `第 ${wave} 波`;
    addFeed(`第 ${wave} 波 · ${n} 个目标`);
  }

  /* ── 更新 ────────────────────────────────────────────── */
  function update(dt) {
    time += dt;
    muzzle = Math.max(0, muzzle - dt * 9);
    shakeAmt = Math.max(0, shakeAmt - dt * 22);
    P.recoil = Math.max(0, P.recoil - dt * 3.2);
    P.hurt = Math.max(0, P.hurt - dt);
    comboT = Math.max(0, comboT - dt);
    if (comboT <= 0) combo = 0;

    /* 移动 */
    let mx = 0, my = 0;
    if (keys.has("w") || keys.has("arrowup")) my += 1;
    if (keys.has("s") || keys.has("arrowdown")) my -= 1;
    if (keys.has("a") || keys.has("arrowleft")) mx -= 1;
    if (keys.has("d") || keys.has("arrowright")) mx += 1;
    mx += stick.x;
    my -= stick.y;
    const m = Math.hypot(mx, my);
    if (m > 1) { mx /= m; my /= m; }

    const sprint = keys.has("shift") ? 1.55 : 1;
    const speed = 3.2 * sprint;
    const dirX = Math.cos(P.dir), dirY = Math.sin(P.dir);
    const rightX = -dirY, rightY = dirX;
    const vx = (dirX * my + rightX * mx) * speed;
    const vy = (dirY * my + rightY * mx) * speed;

    const nx = P.x + vx * dt, ny = P.y + vy * dt;
    if (!wallCollide(nx, P.y, 0.26)) P.x = nx;
    if (!wallCollide(P.x, ny, 0.26)) P.y = ny;

    P.bob += dt * (m > 0.1 ? 11 * sprint : 2);

    /* 武器 */
    P.fireCd -= dt;
    if (P.reloading > 0) {
      P.reloading -= dt;
      if (P.reloading <= 0) { P.mag = P.magSize; sfxReload(); }
    }
    if (firing && P.fireCd <= 0 && P.reloading <= 0) shoot();

    /* 敌人 */
    for (let i = enemies.length - 1; i >= 0; i--) {
      const e = enemies[i];
      e.flash = Math.max(0, e.flash - dt);
      for (let k = e.dmgNums.length - 1; k >= 0; k--) {
        e.dmgNums[k].t -= dt;
        if (e.dmgNums[k].t <= 0) e.dmgNums.splice(k, 1);
      }
      if (e.stun > 0) { e.stun -= dt; }
      else {
        const dx = P.x - e.x, dy = P.y - e.y;
        const d = Math.hypot(dx, dy) || 1;
        const want = e.type === "shooter" ? 5.2 : 1.05;
        let mv = 0;
        if (d > want) mv = 1;
        else if (e.type === "shooter" && d < want - 1.2) mv = -1;

        if (mv !== 0) {
          const nx2 = e.x + (dx / d) * e.speed * mv * dt;
          const ny2 = e.y + (dy / d) * e.speed * mv * dt;
          if (!wallCollide(nx2, e.y, 0.3)) e.x = nx2;
          if (!wallCollide(e.x, ny2, 0.3)) e.y = ny2;
        }

        e.atkCd -= dt;
        if (e.type === "shooter") {
          if (d < 9 && e.atkCd <= 0) {
            e.atkCd = rand(1.6, 2.4);
            projectiles.push({
              x: e.x, y: e.y, z: 0.62,
              vx: dx / d * 6.5, vy: dy / d * 6.5,
              life: 3, dmg: 9,
            });
          }
        } else if (d < 1.25 && e.atkCd <= 0) {
          e.atkCd = 1.1;
          hurtPlayer(9);
          spawnBlood(P.x, P.y, 0, 10);
        }
      }
      // 击退
      if (Math.abs(e.kx) > 0.01 || Math.abs(e.ky) > 0.01) {
        const nx3 = e.x + e.kx * dt, ny3 = e.y + e.ky * dt;
        if (!wallCollide(nx3, e.y, 0.3)) e.x = nx3;
        if (!wallCollide(e.x, ny3, 0.3)) e.y = ny3;
        e.kx *= Math.pow(0.02, dt);
        e.ky *= Math.pow(0.02, dt);
      }
    }

    /* 子弹 */
    for (let i = projectiles.length - 1; i >= 0; i--) {
      const b = projectiles[i];
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.life -= dt;
      if (b.life <= 0 || at(Math.floor(b.x), Math.floor(b.y))) { projectiles.splice(i, 1); continue; }
      if (Math.hypot(b.x - P.x, b.y - P.y) < 0.45) {
        hurtPlayer(b.dmg);
        projectiles.splice(i, 1);
      }
    }

    /* 拾取 */
    for (let i = pickups.length - 1; i >= 0; i--) {
      const p = pickups[i];
      p.t += dt;
      p.life -= dt;
      if (p.life <= 0) { pickups.splice(i, 1); continue; }
      if (Math.hypot(p.x - P.x, p.y - P.y) < 0.75) {
        if (p.kind === "ammo") { P.mag = P.magSize; addFeed("+弹药"); }
        else { P.hp = Math.min(P.maxHp, P.hp + 25); addFeed("+25 生命"); }
        pickups.splice(i, 1);
      }
    }

    /* 粒子 */
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.gravity) p.vz -= p.gravity * dt;
      if (p.z < 0.02) { p.z = 0.02; p.vz *= -0.3; }
      p.vx *= Math.pow(0.1, dt);
      p.vy *= Math.pow(0.1, dt);
    }

    for (let i = tracers.length - 1; i >= 0; i--) {
      tracers[i].life -= dt;
      if (tracers[i].life <= 0) tracers.splice(i, 1);
    }
    for (let i = decals.length - 1; i >= 0; i--) {
      decals[i].life -= dt;
      if (decals[i].life <= 0) decals.splice(i, 1);
    }

    /* 波次 */
    if (spawnQueue > 0 && enemies.length < 14) {
      spawnTimer -= dt;
      if (spawnTimer <= 0) {
        spawnTimer = 0.42;
        spawnEnemy(Math.random() < 0.42 + wave * 0.04 ? "shooter" : "runner");
        spawnQueue--;
      }
    }
    if (!enemies.length && spawnQueue <= 0) {
      waveDelay -= dt;
      if (waveDelay <= 0) {
        waveDelay = 2.4;
        if (wave > 0) score += 120;
        nextWave();
      }
    } else {
      waveDelay = 2.4;
    }

    /* 准星扩散 */
    const spread = 6 + P.recoil * 12 + (m > 0.1 ? 5 : 0);
    el.cross.style.setProperty("--spread", spread.toFixed(1) + "px");
  }

  let spawnTimer = 0;

  /* ── 渲染 ────────────────────────────────────────────── */
  function bloomAdd(x, y, r, color, a) {
    if (!bctx) return;
    const k = bloom.width / W;
    const g = bctx.createRadialGradient(x * k, y * k, 0, x * k, y * k, Math.max(1, r * k));
    g.addColorStop(0, `rgba(${color[0]},${color[1]},${color[2]},${a})`);
    g.addColorStop(1, `rgba(${color[0]},${color[1]},${color[2]},0)`);
    bctx.fillStyle = g;
    bctx.beginPath();
    bctx.arc(x * k, y * k, Math.max(1, r * k), 0, TAU);
    bctx.fill();
  }

  function render() {
    if (bctx) bctx.clearRect(0, 0, bloom.width, bloom.height);
    const shakeX = shakeAmt > 0 ? rand(-shakeAmt, shakeAmt) * 0.5 : 0;
    const shakeY = shakeAmt > 0 ? rand(-shakeAmt, shakeAmt) * 0.5 : 0;

    ctx.save();
    ctx.translate(shakeX, shakeY);

    drawBackdrop();
    drawFloorLights();
    drawWalls();
    drawSprites();
    drawParticles();
    drawDust();
    drawWeapon();

    ctx.restore();

    drawPost();
  }

  function drawBackdrop() {
    const horizon = H / 2 + P.pitch;
    // 天顶
    const g1 = ctx.createLinearGradient(0, 0, 0, horizon);
    g1.addColorStop(0, "#0a0d14");
    g1.addColorStop(1, "#141a26");
    ctx.fillStyle = g1;
    ctx.fillRect(0, 0, W, Math.max(0, horizon));
    // 地面
    const g2 = ctx.createLinearGradient(0, horizon, 0, H);
    g2.addColorStop(0, "#1b1f28");
    g2.addColorStop(1, "#070809");
    ctx.fillStyle = g2;
    ctx.fillRect(0, Math.max(0, horizon), W, H);
  }

  function drawFloorLights() {
    ctx.globalCompositeOperation = "lighter";
    for (const l of lamps) {
      const p = project(l.x, l.y, 0);
      if (!p) continue;
      const rx = Math.min(W * 0.5, (H / p.ty) * 0.85);
      const g = ctx.createRadialGradient(p.screenX, p.screenY, 0, p.screenX, p.screenY, rx);
      g.addColorStop(0, `rgba(${l.c[0]},${l.c[1]},${l.c[2]},.20)`);
      g.addColorStop(0.5, `rgba(${l.c[0]},${l.c[1]},${l.c[2]},.06)`);
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g;
      ctx.save();
      ctx.translate(p.screenX, p.screenY);
      ctx.scale(1, 0.42);
      ctx.beginPath();
      ctx.arc(0, 0, rx, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
    ctx.globalCompositeOperation = "source-over";
  }

  function drawWalls() {
    const px = P.x, py = P.y;
    const dirX = Math.cos(P.dir), dirY = Math.sin(P.dir);
    const planeX = -dirY * 0.72, planeY = dirX * 0.72;
    const horizon = H / 2 + P.pitch;
    const STEP = 2;

    for (let x = 0; x < W; x += STEP) {
      const cameraX = (2 * x) / W - 1;
      const rdx = dirX + planeX * cameraX;
      const rdy = dirY + planeY * cameraX;

      let mapX = Math.floor(px), mapY = Math.floor(py);
      const deltaX = Math.abs(1 / rdx), deltaY = Math.abs(1 / rdy);
      const stepX = rdx < 0 ? -1 : 1, stepY = rdy < 0 ? -1 : 1;
      let sideX = rdx < 0 ? (px - mapX) * deltaX : (mapX + 1 - px) * deltaX;
      let sideY = rdy < 0 ? (py - mapY) * deltaY : (mapY + 1 - py) * deltaY;

      let side = 0, tile = 0, guard = 0;
      while (guard++ < 80) {
        if (sideX < sideY) { sideX += deltaX; mapX += stepX; side = 0; }
        else { sideY += deltaY; mapY += stepY; side = 1; }
        tile = at(mapX, mapY);
        if (tile) break;
      }
      if (!tile) continue;

      const perp = Math.max(0.05, side === 0
        ? (mapX - px + (1 - stepX) / 2) / rdx
        : (mapY - py + (1 - stepY) / 2) / rdy);

      const lineH = H / perp;
      const y0 = horizon - lineH / 2;
      depth[Math.floor(x / STEP)] = perp;
      if (perp > 22) {
        ctx.fillStyle = "#080a0f";
        ctx.fillRect(x, y0, STEP, lineH);
        continue;
      }

      const hitX = px + rdx * perp, hitY = py + rdy * perp;
      let light = 0.56;
      light += muzzle * 1.6 / (1 + perp * perp * 0.05);
      light += 0.22 / (1 + perp * perp * 0.35);
      for (let i = 0; i < lamps.length; i++) {
        const l = lamps[i];
        const ddx = hitX - l.x, ddy = hitY - l.y;
        const d2 = ddx * ddx + ddy * ddy;
        if (d2 < 90) light += l.p * 1.5 / (1 + d2 * 0.62);
      }
      if (side === 1) light *= 0.74;
      light *= 1 - Math.min(0.72, perp / 30);
      light = Math.min(1.7, light);

      const base = WALL_COL[tile] || WALL_COL[1];
      const flick = 1 + Math.sin(hitX * 3.1 + hitY * 2.3) * 0.03;
      const r = clamp(base[0] * light * flick, 0, 255) | 0;
      const g = clamp(base[1] * light * flick, 0, 255) | 0;
      const b = clamp(base[2] * light * flick, 0, 255) | 0;

      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(x, y0, STEP + 1, lineH);

      // 墙面细节：踢脚线 + 中段横带 + 顶边
      if (lineH > 36) {
        ctx.fillStyle = "rgba(0,0,0,.30)";
        ctx.fillRect(x, y0 + lineH * 0.84, STEP + 1, lineH * 0.16);
        ctx.fillStyle = "rgba(0,0,0,.14)";
        ctx.fillRect(x, y0 + lineH * 0.58, STEP + 1, Math.max(1, lineH * 0.02));
        ctx.fillStyle = "rgba(255,255,255,.05)";
        ctx.fillRect(x, y0 + lineH * 0.56, STEP + 1, Math.max(1, lineH * 0.01));
        ctx.fillStyle = "rgba(0,0,0,.22)";
        ctx.fillRect(x, y0, STEP + 1, lineH * 0.05);
      }
    }
  }

  function project(x, y, z) {
    const dirX = Math.cos(P.dir), dirY = Math.sin(P.dir);
    const planeX = -dirY * 0.72, planeY = dirX * 0.72;
    const sx = x - P.x, sy = y - P.y;
    const invDet = 1 / (planeX * dirY - dirX * planeY);
    const tx = invDet * (dirY * sx - dirX * sy);
    const ty = invDet * (-planeY * sx + planeX * sy);
    if (ty <= 0.06) return null;
    const screenX = (W / 2) * (1 + tx / ty);
    const horizon = H / 2 + P.pitch;
    const lineH = H / ty;
    const screenY = horizon + lineH / 2 - (z || 0) * lineH;
    return { screenX, screenY, ty, lineH };
  }

  function drawSprites() {
    const list = [];
    for (const e of enemies) list.push({ kind: "enemy", obj: e, d: (e.x - P.x) ** 2 + (e.y - P.y) ** 2 });
    for (const l of lamps) list.push({ kind: "lamp", obj: l, d: (l.x - P.x) ** 2 + (l.y - P.y) ** 2 });
    for (const p of pickups) list.push({ kind: "pickup", obj: p, d: (p.x - P.x) ** 2 + (p.y - P.y) ** 2 });
    for (const b of projectiles) list.push({ kind: "proj", obj: b, d: (b.x - P.x) ** 2 + (b.y - P.y) ** 2 });
    for (const d of decals) list.push({ kind: "decal", obj: d, d: (d.x - P.x) ** 2 + (d.y - P.y) ** 2 });
    list.sort((a, b) => b.d - a.d);

    for (const item of list) {
      if (item.kind === "enemy") drawEnemySprite(item.obj);
      else if (item.kind === "lamp") drawLampGlow(item.obj);
      else if (item.kind === "pickup") drawPickup(item.obj);
      else if (item.kind === "proj") drawProjectile(item.obj);
      else drawDecal(item.obj);
    }
  }

  function drawEnemySprite(e) {
    const p = project(e.x, e.y, 0);
    if (!p) return;
    const h = H / p.ty * 0.82;
    const w = h * 0.5;
    if (h < 3) return;
    const x0 = p.screenX - w / 2;
    const y0 = p.screenY - h;

    const frame = spriteCache[e.type][e.flash > 0 ? 1 : 0];
    const slice = 8;
    const cols = Math.ceil(w / slice);
    for (let i = 0; i < cols; i++) {
      const sx = x0 + i * slice;
      if (sx < -slice || sx > W) continue;
      const di = Math.floor(clamp(sx, 0, W - 1) / 2);
      if (depth[di] < p.ty) continue;
      const imgX = (i / cols) * SPR.w;
      const imgW = SPR.w / cols;
      ctx.drawImage(frame, imgX, 0, imgW, SPR.h, sx, y0, slice + 0.5, h);
    }

    // 伤害数字
    if (e.dmgNums && e.dmgNums.length) {
      const n = e.dmgNums[e.dmgNums.length - 1];
      ctx.globalAlpha = clamp(n.t / 0.8, 0, 1);
      ctx.fillStyle = "#ffd9a0";
      ctx.font = '700 16px Inter, sans-serif';
      ctx.textAlign = "center";
      ctx.fillText(String(n.v), p.screenX, y0 - 8 - (1 - n.t / 0.8) * 22);
      ctx.globalAlpha = 1;
    }
  }

  function drawLampGlow(l) {
    const p = project(l.x, l.y, 0.66);
    if (!p) return;
    const r = Math.min(H * 0.4, Math.max(14, (H / p.ty) * 0.45));
    const g = ctx.createRadialGradient(p.screenX, p.screenY, 0, p.screenX, p.screenY, r);
    g.addColorStop(0, `rgba(${l.c[0]},${l.c[1]},${l.c[2]},.55)`);
    g.addColorStop(0.35, `rgba(${l.c[0]},${l.c[1]},${l.c[2]},.16)`);
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.globalCompositeOperation = "lighter";
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(p.screenX, p.screenY, r, 0, TAU);
    ctx.fill();
    bloomAdd(p.screenX, p.screenY, r * 1.5, l.c, 0.5);
    // 灯芯
    ctx.fillStyle = "rgba(255,236,200,.95)";
    ctx.beginPath();
    ctx.arc(p.screenX, p.screenY, Math.max(1.5, r * 0.05), 0, TAU);
    ctx.fill();
    ctx.globalCompositeOperation = "source-over";
  }

  function drawPickup(pk) {
    const p = project(pk.x, pk.y, 0.3 + Math.sin(pk.t * 3) * 0.06);
    if (!p) return;
    const size = Math.min(56, Math.max(5, (H / p.ty) * 0.16));
    const col = pk.kind === "ammo" ? "#ffcf7a" : "#6fffd2";
    ctx.globalCompositeOperation = "lighter";
    const g = ctx.createRadialGradient(p.screenX, p.screenY, 0, p.screenX, p.screenY, size * 2.4);
    g.addColorStop(0, col + "cc");
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(p.screenX, p.screenY, size * 2.4, 0, TAU);
    ctx.fill();
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = col;
    ctx.fillRect(p.screenX - size * 0.5, p.screenY - size * 0.5, size, size);
  }

  function drawProjectile(b) {
    const p = project(b.x, b.y, b.z);
    if (!p) return;
    const r = Math.min(26, Math.max(2, (H / p.ty) * 0.05));
    ctx.globalCompositeOperation = "lighter";
    ctx.fillStyle = "rgba(255,110,140,.95)";
    ctx.beginPath();
    ctx.arc(p.screenX, p.screenY, r * 2.2, 0, TAU);
    ctx.fill();
    ctx.fillStyle = "#fff0f2";
    ctx.beginPath();
    ctx.arc(p.screenX, p.screenY, r * 0.7, 0, TAU);
    ctx.fill();
    ctx.globalCompositeOperation = "source-over";
  }

  function drawDecal(d) {
    const p = project(d.x, d.y, d.z);
    if (!p) return;
    const r = Math.max(1, (H / p.ty) * 0.03);
    ctx.fillStyle = "rgba(0,0,0,.6)";
    ctx.beginPath();
    ctx.arc(p.screenX, p.screenY, r, 0, TAU);
    ctx.fill();
  }

  function drawDust() {
    ctx.globalCompositeOperation = "lighter";
    for (const d of dust) {
      const x = d.x + Math.sin(time * d.sp + d.ph) * 0.25;
      const y = d.y + Math.cos(time * d.sp * 0.8 + d.ph) * 0.25;
      const p = project(x, y, d.z);
      if (!p) continue;
      const r = Math.min(4.5, Math.max(0.6, (H / p.ty) * d.size * 5));
      const a = 0.10 + Math.sin(time * 1.7 + d.ph) * 0.05;
      ctx.fillStyle = `rgba(255,214,170,${a})`;
      ctx.beginPath();
      ctx.arc(p.screenX, p.screenY, r, 0, TAU);
      ctx.fill();
    }
    ctx.globalCompositeOperation = "source-over";
  }

  function drawParticles() {
    ctx.globalCompositeOperation = "lighter";
    for (const p of particles) {
      const pr = project(p.x, p.y, p.z);
      if (!pr) continue;
      const r = Math.max(0.8, (H / pr.ty) * p.size * 8);
      const a = clamp(p.life / p.max, 0, 1);
      if (p.glow) {
        ctx.fillStyle = `rgba(${p.color[0]},${p.color[1]},${p.color[2]},${a * 0.9})`;
      } else {
        ctx.fillStyle = `rgba(${p.color[0]},${p.color[1]},${p.color[2]},${a * 0.7})`;
      }
      ctx.beginPath();
      ctx.arc(pr.screenX, pr.screenY, r, 0, TAU);
      ctx.fill();
    }
    // 曳光
    for (const t of tracers) {
      const a = project(t.x, t.y, 0.5);
      const b = project(t.x2, t.y2, 0.5);
      if (!a || !b) continue;
      ctx.strokeStyle = `rgba(255,220,150,${(t.life / t.max) * 0.8})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(a.screenX, a.screenY);
      ctx.lineTo(b.screenX, b.screenY);
      ctx.stroke();
    }
    ctx.globalCompositeOperation = "source-over";
  }

  /* ── 武器 ────────────────────────────────────────────── */
  function drawWeapon() {
    const bobX = Math.sin(P.bob) * 7;
    const bobY = Math.abs(Math.cos(P.bob)) * 5;
    const rec = P.recoil * 22;
    const reloadDrop = P.reloading > 0 ? Math.sin((1 - P.reloading / 1.45) * Math.PI) * 48 : 0;

    ctx.save();
    ctx.translate(W * 0.74 + bobX + rec * 0.3, H * 0.92 + bobY + rec + reloadDrop);
    ctx.rotate(-0.12);

    // 枪托
    ctx.fillStyle = "#141920";
    ctx.beginPath();
    ctx.moveTo(52, -14);
    ctx.lineTo(128, 4);
    ctx.lineTo(132, 44);
    ctx.lineTo(54, 26);
    ctx.closePath();
    ctx.fill();

    // 握把
    ctx.fillStyle = "#171d26";
    ctx.beginPath();
    ctx.moveTo(30, 12);
    ctx.lineTo(58, 18);
    ctx.lineTo(48, 72);
    ctx.lineTo(18, 64);
    ctx.closePath();
    ctx.fill();

    // 机匣
    const body = ctx.createLinearGradient(-60, -26, 60, 30);
    body.addColorStop(0, "#39424f");
    body.addColorStop(0.45, "#222a35");
    body.addColorStop(1, "#10151c");
    ctx.fillStyle = body;
    roundRectPath(-64, -22, 128, 42, 6);
    ctx.fill();

    // 弹匣
    ctx.fillStyle = "#1b222c";
    ctx.beginPath();
    ctx.moveTo(-22, 18);
    ctx.lineTo(14, 18);
    ctx.lineTo(6, 66);
    ctx.lineTo(-30, 60);
    ctx.closePath();
    ctx.fill();

    // 护木
    ctx.fillStyle = "#242d38";
    roundRectPath(-150, -16, 92, 26, 5);
    ctx.fill();

    // 枪管
    ctx.fillStyle = "#0d1116";
    ctx.fillRect(-206, -10, 62, 13);
    ctx.fillStyle = "#2a333f";
    ctx.fillRect(-206, -10, 62, 3);
    // 消焰器
    ctx.fillStyle = "#12171e";
    ctx.fillRect(-214, -14, 14, 21);

    // 瞄具
    ctx.fillStyle = "#1a212b";
    roundRectPath(-24, -42, 44, 16, 4);
    ctx.fill();
    ctx.fillStyle = "rgba(140,220,255,.55)";
    ctx.fillRect(-16, -38, 8, 8);

    // 高光
    ctx.strokeStyle = "rgba(170,210,255,.28)";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-150, -16);
    ctx.lineTo(-64, -22);
    ctx.lineTo(64, -22);
    ctx.stroke();

    // 枪口火光
    if (muzzle > 0.3) {
      const mx = -214, my = -4;
      const r = 20 + muzzle * 46;
      const g = ctx.createRadialGradient(mx, my, 0, mx, my, r);
      g.addColorStop(0, "rgba(255,250,220,.98)");
      g.addColorStop(0.35, "rgba(255,190,90,.7)");
      g.addColorStop(1, "rgba(255,120,40,0)");
      ctx.globalCompositeOperation = "lighter";
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(mx, my, r, 0, TAU);
      ctx.fill();
      bloomAdd(W * 0.74 + bobX + rec * 0.3 + mx, H * 0.92 + bobY + rec + reloadDrop + my, r * 2.2, [255, 200, 130], 0.85);
      // 星芒
      ctx.fillStyle = "rgba(255,246,214,.95)";
      ctx.beginPath();
      ctx.moveTo(mx - 26, my - 3);
      ctx.lineTo(mx + 10, my - 16);
      ctx.lineTo(mx + 2, my - 2);
      ctx.lineTo(mx + 12, my + 12);
      ctx.closePath();
      ctx.fill();
      ctx.globalCompositeOperation = "source-over";
    }
    ctx.restore();
  }

  function roundRectPath(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  /* ── 后处理 ──────────────────────────────────────────── */
  function drawPost() {
    // 枪口闪光：全屏提亮
    if (muzzle > 0.25) {
      ctx.globalCompositeOperation = "lighter";
      const g = ctx.createRadialGradient(W * 0.6, H * 0.62, 0, W * 0.6, H * 0.62, W * 0.55);
      g.addColorStop(0, `rgba(255,210,140,${muzzle * 0.16})`);
      g.addColorStop(1, "rgba(255,180,100,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = "source-over";
    }

    // 受击红
    if (P.hurt > 0) {
      ctx.fillStyle = `rgba(200,30,40,${P.hurt * 0.28})`;
      ctx.fillRect(0, 0, W, H);
    }

    // 泛光
    if (bloom) {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      if ("filter" in ctx) ctx.filter = "blur(10px)";
      ctx.globalAlpha = 0.9;
      ctx.drawImage(bloom, 0, 0, W, H);
      ctx.restore();
      ctx.globalAlpha = 1;
    }

    // 暗角
    const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.32, W / 2, H / 2, Math.max(W, H) * 0.72);
    vg.addColorStop(0, "rgba(0,0,0,0)");
    vg.addColorStop(1, "rgba(0,0,0,.62)");
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);

    // 颗粒
    if (grain) {
      const pat = ctx.createPattern(grain, "repeat");
      ctx.globalAlpha = 0.045;
      ctx.fillStyle = pat;
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 1;
    }
  }

  /* ── HUD ─────────────────────────────────────────────── */
  function updateHud() {
    el.hpFill.style.width = (Math.max(0, P.hp / P.maxHp) * 100).toFixed(1) + "%";
    el.hpNum.textContent = String(Math.ceil(P.hp));
    el.kills.textContent = String(kills);
    el.score.textContent = String(score);
    el.ammoNum.textContent = String(P.mag);
    el.ammoBox.classList.toggle("is-low", P.mag <= 6);
    el.reload.classList.toggle("is-on", P.reloading > 0);
    if (P.reloading > 0) {
      el.reload.querySelector("i").style.width = ((1 - P.reloading / 1.45) * 100).toFixed(0) + "%";
    }
  }

  /* ── 流程 ────────────────────────────────────────────── */
  let last = 0, raf = 0;

  function loop(ts) {
    const dt = Math.min((ts - last) / 1000 || 0, 0.05);
    last = ts;
    if (state === "playing") {
      update(dt);
      updateHud();
    }
    try {
      render();
    } catch (err) {
      if (!loop._warned) { console.error("render error:", err); loop._warned = true; }
    }
    raf = requestAnimationFrame(loop);
  }

  function reset() {
    P.x = 12.5; P.y = 19.5; P.dir = -Math.PI / 2; P.pitch = 0;
    P.hp = 100; P.mag = 30; P.reloading = 0; P.recoil = 0; P.dead = false;
    P.fireCd = 0; P.hurt = 0;
    wave = 0; kills = 0; score = 0; shotsFired = 0; shotsHit = 0;
    muzzle = 0; shakeAmt = 0; time = 0; combo = 0; comboT = 0;
    spawnQueue = 0; waveDelay = 0; spawnTimer = 0;
    enemies.length = 0; projectiles.length = 0; pickups.length = 0;
    particles.length = 0; tracers.length = 0; decals.length = 0;
    el.feed.innerHTML = "";
    el.wave.textContent = "第 1 波";
    el.result.classList.remove("is-open");
    el.pause.classList.remove("is-open");
    updateHud();
  }

  function startGame() {
    reset();
    state = "playing";
    last = performance.now();
    el.tutorial.classList.remove("is-open");
    el.tutorial2.classList.remove("is-open");
    nextWave();
    initAudio();
    if (!isTouch && cv.requestPointerLock) cv.requestPointerLock();
  }

  function togglePause() {
    if (state === "playing") {
      state = "paused";
      el.pause.classList.add("is-open");
      if (document.pointerLockElement) document.exitPointerLock();
    } else if (state === "paused") {
      state = "playing";
      last = performance.now();
      el.pause.classList.remove("is-open");
      if (!isTouch && cv.requestPointerLock) cv.requestPointerLock();
    }
  }

  function endGame() {
    if (state === "over") return;
    state = "over";
    P.dead = true;
    if (document.pointerLockElement) document.exitPointerLock();
    el.resultKicker.textContent = "K.I.A.";
    el.resultTitle.textContent = "你倒下了";
    el.rKills.textContent = String(kills);
    el.rScore.textContent = String(score);
    el.rWave.textContent = String(wave);
    el.rAcc.textContent = shotsFired ? Math.round((shotsHit / shotsFired) * 100) + "%" : "0%";
    el.rNote.textContent = `坚持了 ${Math.floor(time)} 秒 · 最高连杀 ${Math.max(1, combo)}`;
    el.result.classList.add("is-open");
    el.pause.classList.remove("is-open");
  }

  function restart() {
    reset();
    state = "playing";
    last = performance.now();
    nextWave();
    if (!isTouch && cv.requestPointerLock) cv.requestPointerLock();
  }

  /* ── 事件 ────────────────────────────────────────────── */
  $("tutNext").addEventListener("click", () => {
    el.tutorial.classList.remove("is-open");
    el.tutorial2.classList.add("is-open");
  });
  const skip = () => startGame();
  $("tutSkip").addEventListener("click", skip);
  $("tutSkip2").addEventListener("click", skip);
  $("tutStart").addEventListener("click", skip);
  $("pauseBtn").addEventListener("click", togglePause);
  $("resumeBtn").addEventListener("click", togglePause);
  $("restartBtn").addEventListener("click", restart);
  $("againBtn").addEventListener("click", restart);

  addEventListener("resize", resize);
  addEventListener("orientationchange", () => setTimeout(resize, 200));

  /* ── 启动 ────────────────────────────────────────────── */
  initDust();
  resize();
  updateHud();
  last = performance.now();
  raf = requestAnimationFrame(loop);

  /* ── 调试 ────────────────────────────────────────────── */
  window.__zp = {
    get state() { return state; },
    get player() { return P; },
    get enemies() { return enemies; },
    get wave() { return wave; },
    get kills() { return kills; },
    get score() { return score; },
    get counts() { return { enemies: enemies.length, parts: particles.length, projectiles: projectiles.length, pickups: pickups.length }; },
    start: startGame,
    restart,
    fire() { shoot(); },
    spawn(type) { spawnEnemy(type || "runner"); },
    hurt(n) { hurtPlayer(n); },
    killAll() { enemies.slice().forEach(killEnemy); },
    setWave(n) { wave = n; nextWave(); },
    togglePause,
  };
})();
