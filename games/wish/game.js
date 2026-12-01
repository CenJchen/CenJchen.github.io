/* ============================================================
   许个愿 · MAKE A WISH
   横版忍者动作 —— 无限横向卷轴 / 分块场景 / 多层视差
   ============================================================ */
(() => {
  "use strict";

  /* ── DOM ─────────────────────────────────────────────── */
  const cv = document.getElementById("cv");
  const ctx = cv.getContext("2d", { alpha: false });
  const $ = (id) => document.getElementById(id);
  const stage = $("stage");

  const el = {
    hpFill: $("hpFill"), hpText: $("hpText"), enFill: $("enFill"), enText: $("enText"),
    waveText: $("waveText"), waveSub: $("waveSub"),
    combo: $("combo"), pause: $("pause"), result: $("result"),
    tutorial: $("tutorial"), tutorial2: $("tutorial2"),
    banner: $("banner"),
    rScore: $("rScore"), rCombo: $("rCombo"), rWave: $("rWave"), rTime: $("rTime"),
    rNote: $("rNote"), resultKicker: $("resultKicker"), resultTitle: $("resultTitle"),
    skills: {
      shuriken: $("sk-shuriken"), whirl: $("sk-whirl"),
      sub: $("sk-sub"), dash: $("sk-dash"),
    },
  };

  const isTouch = matchMedia("(pointer: coarse)").matches;
  if (isTouch) stage.classList.add("is-touch");

  /* ── 工具 ────────────────────────────────────────────── */
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const rand = (a, b) => a + Math.random() * (b - a);
  const lerp = (a, b, t) => a + (b - a) * t;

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
  const smoothstep = (a, b, x) => {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  };

  /* ── 画布 ────────────────────────────────────────────── */
  let W = 0, H = 0, DPR = 1, GY = 0, SCALE = 1;
  let vignette = null;

  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    cv.width = Math.round(W * DPR);
    cv.height = Math.round(H * DPR);
    cv.style.width = W + "px";
    cv.style.height = H + "px";
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);

    GY = isTouch ? Math.round(H - Math.min(210, H * 0.3)) : Math.round(H * 0.8);
    SCALE = clamp(H / 570, 0.82, 1.62);

    vignette = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.32, W / 2, H / 2, Math.max(W, H) * 0.78);
    vignette.addColorStop(0, "rgba(0,0,0,0)");
    vignette.addColorStop(1, "rgba(20,6,10,.42)");

    if (P) P.y = GY;
    updateChunks(true);
  }

  /* ── 世界 / 相机 ─────────────────────────────────────── */
  const CHUNK = 1024;
  const SECTION_LEN = 2800;     // 场景段落长度
  const chunks = new Map();
  const cam = { x: 0 };
  let shake = 0;

  /* ── 调色板（场景段落） ──────────────────────────────── */
  const PALETTES = [
    { // 0 老街
      skyTop: [58, 34, 60], skyBottom: [240, 168, 104], sun: [255, 226, 172],
      far: [96, 58, 78], mid: [58, 38, 38], near: [44, 30, 28],
      ground: [86, 68, 50], accent: [255, 180, 110],
    },
    { // 1 商业街
      skyTop: [70, 30, 58], skyBottom: [246, 158, 100], sun: [255, 232, 188],
      far: [112, 52, 74], mid: [62, 32, 38], near: [46, 26, 24],
      ground: [92, 70, 52], accent: [255, 150, 96],
    },
    { // 2 桥下
      skyTop: [58, 58, 88], skyBottom: [238, 178, 134], sun: [255, 228, 196],
      far: [96, 92, 118], mid: [64, 62, 74], near: [48, 46, 54],
      ground: [96, 86, 70], accent: [214, 204, 255],
    },
    { // 3 BOSS 街区
      skyTop: [104, 30, 48], skyBottom: [255, 142, 90], sun: [255, 198, 140],
      far: [122, 38, 52], mid: [66, 24, 30], near: [50, 18, 22],
      ground: [96, 54, 38], accent: [255, 112, 84],
    },
  ];

  function paletteAt(x) {
    const i = Math.floor(x / SECTION_LEN);
    const local = x - i * SECTION_LEN;
    const t = smoothstep(SECTION_LEN - 520, SECTION_LEN, local);
    const a = PALETTES[((i % 4) + 4) % 4];
    const b = PALETTES[(((i + 1) % 4) + 4) % 4];
    if (t <= 0) return a;
    const mix = (k) => [
      Math.round(lerp(a[k][0], b[k][0], t)),
      Math.round(lerp(a[k][1], b[k][1], t)),
      Math.round(lerp(a[k][2], b[k][2], t)),
    ];
    return {
      skyTop: mix("skyTop"), skyBottom: mix("skyBottom"), sun: mix("sun"),
      far: mix("far"), mid: mix("mid"), near: mix("near"),
      ground: mix("ground"), accent: mix("accent"),
    };
  }

  function sectionName(x) {
    const n = ((Math.floor(x / SECTION_LEN) % 4) + 4) % 4;
    return ["老街", "商业街", "桥下", "BOSS 街区"][n];
  }
  function sectionIndex(x) {
    return ((Math.floor(x / SECTION_LEN) % 4) + 4) % 4;
  }

  const rgb = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

  /* ── 分块生成 ────────────────────────────────────────── */
  function getChunk(cx) {
    let c = chunks.get(cx);
    if (c) return c;
    const rng = mulberry32(hash2(cx, 4242));
    const x0 = cx * CHUNK;
    const props = [];
    const n = 10 + Math.floor(rng() * 7);
    for (let i = 0; i < n; i++) {
      const t = rng();
      const x = x0 + rng() * CHUNK;
      let type = "grass";
      if (t < 0.34) type = "grass";
      else if (t < 0.56) type = "stone";
      else if (t < 0.72) type = "lantern";
      else if (t < 0.86) type = "stake";
      else type = "flowers";
      props.push({ type, x, h: 12 + rng() * 26, seed: rng() * 9, w: 10 + rng() * 18 });
    }
    const fg = [];
    const fn = 1 + Math.floor(rng() * 3);
    for (let i = 0; i < fn; i++) {
      fg.push({
        x: x0 + rng() * CHUNK,
        type: rng() < 0.5 ? "bush" : "tallgrass",
        h: 40 + rng() * 70,
        w: 40 + rng() * 70,
        seed: rng() * 9,
      });
    }
    c = { cx, props, fg };
    chunks.set(cx, c);
    return c;
  }

  function updateChunks(force) {
    const c0 = Math.floor((cam.x - W / 2 - CHUNK) / CHUNK);
    const c1 = Math.floor((cam.x + W / 2 + CHUNK) / CHUNK);
    for (let i = c0; i <= c1; i++) getChunk(i);
    for (const [k, c] of chunks) {
      if (c.cx < c0 - 1 || c.cx > c1 + 1) chunks.delete(k);
    }
  }

  /* ── 游戏状态 ────────────────────────────────────────── */
  let state = "tutorial";
  let time = 0;
  let hits = 0, kills = 0, score = 0;
  let combo = 0, comboTimer = 0, maxCombo = 0;
  let wave = 0, waveDelay = 0, spawnQueue = 0, runId = 0;
  let pending = [];   // {type, dir, dist, at}  用时间推进，不用 setTimeout
  let waveClock = 0;
  let hitFlash = 0;
  let outcome = null;
  let lastSection = -1;

  let P = null;
  let enemies = [];
  let shots = [];
  let eshots = [];
  let parts = [];
  let nums = [];
  let slashes = [];
  let decoys = [];

  const SKILL = {
    shuriken: { cost: 18, cd: 2.2, name: "手里剑" },
    whirl: { cost: 30, cd: 5.5, name: "旋风斩" },
    sub: { cost: 25, cd: 9, name: "替身术" },
    dash: { cost: 0, cd: 0.85, name: "突进" },
  };

  /* ── 玩家 ────────────────────────────────────────────── */
  function makePlayer() {
    return {
      x: 0, y: GY, vx: 0, vy: 0,
      w: 28, h: 64,
      speed: 300,
      onGround: true,
      facing: 1,
      hp: 100, maxHp: 100,
      energy: 100, maxEnergy: 100,
      atk: 0, atkT: 0, atkTotal: 0, atkIdx: 0, atkHit: false,
      comboT: 0,
      dash: 0, dashCd: 0, dashHits: null,
      invuln: 0, hurt: 0,
      cd: { shuriken: 0, whirl: 0, sub: 0, dash: 0 },
      walkT: 0,
    };
  }

  const ETYPE = {
    grunt: { hp: 46, w: 30, h: 58, speed: 108, dmg: 10, range: 58, wind: 0.42, color: "#2a1520", accent: "#ff8a5c", score: 50 },
    fast: { hp: 32, w: 24, h: 52, speed: 178, dmg: 8, range: 52, wind: 0.3, color: "#241018", accent: "#ffc247", score: 60 },
    thrower: { hp: 40, w: 28, h: 56, speed: 84, dmg: 9, range: 240, wind: 0.55, color: "#1e1424", accent: "#cfa0ff", score: 70 },
    boss: { hp: 460, w: 58, h: 96, speed: 128, dmg: 22, range: 96, wind: 0.6, color: "#2a0a18", accent: "#ff5a72", score: 900 },
  };

  const enemyPool = [];
  function spawnEnemy(type, x) {
    const t = ETYPE[type];
    const e = enemyPool.pop() || {};
    e.type = type; e.x = x; e.y = GY;
    e.vx = 0; e.vy = 0;
    e.w = t.w * SCALE; e.h = t.h * SCALE;
    e.hp = t.hp; e.maxHp = t.hp;
    e.dmg = t.dmg; e.speed = t.speed * SCALE; e.range = t.range * SCALE;
    e.color = t.color; e.accent = t.accent;
    e.facing = 1; e.state = "chase"; e.t = 0; e.wind = t.wind;
    e.hitT = 0; e.stun = 0; e.dead = false;
    e.boss = type === "boss";
    e.shootCd = rand(1.2, 2.4);
    e.special = "none"; e.specialT = rand(2, 3.5); e.atkCd = rand(0.6, 1.2);
    enemies.push(e);
    return e;
  }

  function removeEnemy(e) {
    const i = enemies.indexOf(e);
    if (i >= 0) enemies.splice(i, 1);
    enemyPool.push(e);
  }

  /* ── 战斗 ────────────────────────────────────────────── */
  function rectHit(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }
  function playerBox() {
    return { x: P.x - P.w / 2, y: P.y - P.h, w: P.w, h: P.h };
  }

  function hurtPlayer(dmg, fromX) {
    if (P.invuln > 0 || state !== "playing" || P.dash > 0) return;
    P.hp -= dmg;
    P.invuln = 0.85;
    P.hurt = 0.3;
    shake = Math.min(16, shake + 9);
    hitFlash = 0.25;
    const dir = P.x < fromX ? -1 : 1;
    P.vx = dir * 260;
    combo = 0; comboTimer = 0;
    for (let i = 0; i < 12; i++) {
      parts.push({ x: P.x, y: P.y - P.h * 0.55, vx: rand(-220, 220), vy: rand(-260, 60), life: 0.45, max: 0.45, r: rand(1.5, 4), color: "#ff8a5c" });
    }
    if (P.hp <= 0) { P.hp = 0; endGame(); }
  }

  function hurtEnemy(e, dmg, kb, crit) {
    if (e.dead) return;
    e.hp -= dmg;
    e.hitT = 0.12;
    e.stun = 0.22;
    e.vx += kb * (e.facing > 0 ? -1 : 1) * (e.boss ? 0.18 : 1);
    hits++;
    combo++; comboTimer = 2.4;
    maxCombo = Math.max(maxCombo, combo);
    score += 8 + Math.min(combo, 40) * 2;
    popCombo();

    nums.push({ x: e.x + rand(-10, 10), y: e.y - e.h - 10, vy: -60, life: 0.8, max: 0.8, text: Math.round(dmg), crit: !!crit });

    for (let i = 0; i < 6; i++) {
      parts.push({
        x: e.x + rand(-10, 10), y: e.y - e.h * 0.6 + rand(-14, 14),
        vx: rand(-160, 160), vy: rand(-220, 40),
        life: 0.4, max: 0.4, r: rand(1.2, 3), color: "#ffd18a",
      });
    }
    shake = Math.min(14, shake + 3);

    if (e.hp <= 0) {
      e.dead = true;
      kills++;
      score += e.boss ? 900 : (ETYPE[e.type].score || 50);
      for (let i = 0; i < (e.boss ? 40 : 14); i++) {
        parts.push({
          x: e.x + rand(-14, 14), y: e.y - e.h * 0.5 + rand(-20, 20),
          vx: rand(-400, 400), vy: rand(-420, 120),
          life: rand(0.4, 0.9), max: 0.9, r: rand(1.5, e.boss ? 5 : 3), color: e.accent,
        });
      }
      removeEnemy(e);
      if (e.boss) shake = 26;
    }
  }

  function damageArea(cx, cy, radius, dmg, kb) {
    for (const e of enemies.slice()) {
      if (Math.hypot(e.x - cx, (e.y - e.h * 0.5) - cy) < radius + e.w * 0.5) hurtEnemy(e, dmg, kb, false);
    }
  }

  /* ── 玩家动作 ────────────────────────────────────────── */
  function doAttack() {
    if (state !== "playing" || P.dash > 0) return;
    if (P.atkT > P.atkTotal * 0.42) return;
    P.atkIdx = P.comboT > 0 ? (P.atkIdx % 3) + 1 : 1;
    P.atkT = [0.24, 0.24, 0.32][P.atkIdx - 1];
    P.atkTotal = P.atkT;
    P.atk = P.atkT;
    P.atkHit = false;
    P.comboT = 0.62;
    slashes.push({ t: 0, max: 0.26, idx: P.atkIdx, x: P.x, y: P.y - P.h * 0.55, facing: P.facing });
  }

  function doJump() {
    if (state !== "playing" || !P.onGround || P.dash > 0) return;
    P.vy = -980 * Math.sqrt(SCALE);
    P.onGround = false;
    for (let i = 0; i < 8; i++) {
      parts.push({ x: P.x + rand(-10, 10), y: GY, vx: rand(-90, 90), vy: rand(-90, -10), life: 0.4, max: 0.4, r: rand(1, 3), color: "#e0b98a" });
    }
  }

  function doDash() {
    if (state !== "playing" || P.cd.dash > 0 || P.dash > 0) return;
    P.dash = 0.2;
    P.invuln = Math.max(P.invuln, 0.22);
    P.cd.dash = SKILL.dash.cd;
    P.vx = P.facing * 1150 * SCALE;
    P.dashHits = new Set();
    for (let i = 0; i < 10; i++) {
      parts.push({ x: P.x, y: P.y - P.h * 0.5 + rand(-20, 20), vx: rand(-140, 140), vy: rand(-40, 40), life: 0.35, max: 0.35, r: rand(1.5, 4), color: "#9be8ff" });
    }
  }

  function doSkill(name) {
    if (state !== "playing") return;
    const s = SKILL[name];
    if (!s || P.cd[name] > 0 || P.energy < s.cost) return;
    P.energy -= s.cost;
    P.cd[name] = s.cd;

    if (name === "shuriken") {
      shots.push({ x: P.x + P.facing * 26, y: P.y - P.h * 0.62, vx: P.facing * 980, vy: 0, r: 9 * SCALE, dmg: 24, life: 1.4, spin: 0 });
    } else if (name === "whirl") {
      damageArea(P.x, P.y - P.h * 0.5, 118 * SCALE, 34, 380);
      slashes.push({ t: 0, max: 0.4, idx: 9, x: P.x, y: P.y - P.h * 0.5, facing: P.facing });
      for (let i = 0; i < 22; i++) {
        const a = (i / 22) * TAU;
        parts.push({
          x: P.x + Math.cos(a) * 40, y: P.y - P.h * 0.5 + Math.sin(a) * 24,
          vx: Math.cos(a) * 260, vy: Math.sin(a) * 160,
          life: 0.5, max: 0.5, r: rand(1.5, 4), color: "#ffd88a",
        });
      }
      shake = Math.max(shake, 8);
    } else if (name === "sub") {
      decoys.push({ x: P.x, y: P.y, t: 0, max: 0.55 });
      P.invuln = 1.0;
      P.x -= P.facing * 150;
      for (let i = 0; i < 20; i++) {
        parts.push({
          x: P.x + rand(-20, 20), y: P.y - rand(10, 60),
          vx: rand(-160, 160), vy: rand(-160, 40),
          life: rand(0.3, 0.6), max: 0.6, r: rand(2, 6), color: "#f0d8b8",
        });
      }
    }
  }

  /* ── 波次 ────────────────────────────────────────────── */
  function spawnAhead(type, delaySec) {
    pending.push({
      type,
      dir: Math.random() < 0.6 ? 1 : -1,
      dist: W * (0.58 + Math.random() * 0.3),
      at: waveClock + (delaySec || 0),
    });
    spawnQueue = pending.length;
  }

  function startWave(n) {
    wave = n;
    const boss = n % 4 === 0;
    el.waveText.textContent = `第 ${n} 波`;
    el.waveSub.textContent = boss ? "BOSS" : sectionName(cam.x);
    showBanner(boss ? "守卫来了" : `第 ${n} 波`);

    const base = 2 + Math.min(5, Math.floor(n / 2));
    let d = 0;
    if (boss) {
      spawnAhead("boss", 0.12);
      for (let i = 0; i < 2; i++) { spawnAhead("grunt", 0.5 + i * 0.26); }
    } else {
      for (let i = 0; i < base; i++) {
        const type = n > 5 && i % 3 === 2 ? "thrower" : n > 2 && i % 3 === 1 ? "fast" : "grunt";
        spawnAhead(type, d);
        d += 0.24;
      }
    }
  }

  /* ── 更新 ────────────────────────────────────────────── */
  function update(dt) {
    time += dt;
    shake = Math.max(0, shake - dt * 40);
    hitFlash = Math.max(0, hitFlash - dt);
    comboTimer = Math.max(0, comboTimer - dt);
    if (comboTimer <= 0 && combo > 0) combo = 0;

    for (const k in P.cd) P.cd[k] = Math.max(0, P.cd[k] - dt);
    P.energy = Math.min(P.maxEnergy, P.energy + 10 * dt);
    P.invuln = Math.max(0, P.invuln - dt);
    P.hurt = Math.max(0, P.hurt - dt);
    P.comboT = Math.max(0, P.comboT - dt);

    /* 移动 */
    let mx = 0;
    if (keys.has("a") || keys.has("arrowleft")) mx -= 1;
    if (keys.has("d") || keys.has("arrowright")) mx += 1;

    if (P.dash > 0) {
      P.dash -= dt;
      P.vx = P.facing * 1150 * SCALE;
      const box = { x: P.x - P.w / 2, y: P.y - P.h, w: P.w + 20, h: P.h };
      for (const e of enemies.slice()) {
        if (P.dashHits.has(e)) continue;
        if (rectHit(box, { x: e.x - e.w / 2, y: e.y - e.h, w: e.w, h: e.h })) {
          P.dashHits.add(e);
          hurtEnemy(e, 18, 320, false);
        }
      }
    } else if (mx !== 0) {
      P.facing = mx;
      P.vx += (mx * P.speed * SCALE - P.vx) * Math.min(1, dt * 14);
      P.walkT += dt * 10;
    } else {
      P.vx *= Math.pow(0.001, dt);
    }

    P.x += P.vx * dt;

    P.vy += 2600 * dt;
    P.y += P.vy * dt;
    if (P.y >= GY) { P.y = GY; P.vy = 0; P.onGround = true; }
    else P.onGround = false;

    /* 相机：缓动 + 朝向前瞻 */
    const target = P.x + P.facing * 90;
    cam.x += (target - cam.x) * (1 - Math.exp(-5.5 * dt));
    updateChunks();

    /* 攻击判定 */
    if (P.atkT > 0) {
      const total = P.atkTotal || 0.24;
      P.atkT -= dt;
      const elapsed = total - P.atkT;
      if (!P.atkHit && elapsed > 0.04 && elapsed < 0.2) {
        const reach = [70, 76, 92][P.atkIdx - 1] * SCALE;
        const box = {
          x: P.facing > 0 ? P.x + 8 : P.x - reach - 8,
          y: P.y - P.h * 1.02,
          w: reach, h: P.h * 0.95,
        };
        for (const e of enemies.slice()) {
          if (rectHit(box, { x: e.x - e.w / 2, y: e.y - e.h, w: e.w, h: e.h })) {
            const dmg = [14, 16, 27][P.atkIdx - 1];
            const kb = [190, 230, 560][P.atkIdx - 1];
            hurtEnemy(e, dmg, kb, P.atkIdx === 3);
            P.atkHit = true;
            if (P.atkIdx === 3) shake = Math.max(shake, 9);
          }
        }
      }
    }

    /* 手里剑 */
    for (let i = shots.length - 1; i >= 0; i--) {
      const s = shots[i];
      s.x += s.vx * dt;
      s.spin += dt * 22;
      s.life -= dt;
      let hit = false;
      for (const e of enemies.slice()) {
        if (rectHit({ x: s.x - s.r, y: s.y - s.r, w: s.r * 2, h: s.r * 2 }, { x: e.x - e.w / 2, y: e.y - e.h, w: e.w, h: e.h })) {
          hurtEnemy(e, s.dmg, 260, false);
          hit = true; break;
        }
      }
      if (hit || s.life <= 0 || Math.abs(s.x - cam.x) > W) shots.splice(i, 1);
    }

    /* 敌人 */
    const recycleD = W * 0.95 + 480;
    for (const e of enemies.slice()) {
      e.t += dt;
      e.hitT = Math.max(0, e.hitT - dt);

      if (Math.abs(e.x - cam.x) > recycleD) { removeEnemy(e); continue; }  // 身后回收

      if (Math.abs(e.vx) > 1) {
        e.x += e.vx * dt;
        e.vx *= Math.pow(0.002, dt);
      }
      if (e.stun > 0) { e.stun -= dt; continue; }

      const dx = P.x - e.x;
      const dist = Math.abs(dx);
      e.facing = dx >= 0 ? 1 : -1;

      if (e.boss) updateBoss(e, dt, dist);
      else if (e.type === "thrower") updateThrower(e, dt, dist);
      else updateMelee(e, dt, dist);
    }

    /* 敌镖 */
    for (let i = eshots.length - 1; i >= 0; i--) {
      const b = eshots[i];
      b.x += b.vx * dt; b.y += b.vy * dt;
      b.life -= dt;
      b.spin += dt * 16;
      if (rectHit({ x: b.x - b.r, y: b.y - b.r, w: b.r * 2, h: b.r * 2 }, playerBox())) {
        hurtPlayer(b.dmg, b.x);
        eshots.splice(i, 1); continue;
      }
      if (b.life <= 0 || Math.abs(b.x - cam.x) > W) eshots.splice(i, 1);
    }

    /* 特效 */
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      p.life -= dt;
      if (p.life <= 0) { parts.splice(i, 1); continue; }
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.vy += 900 * dt;
      p.vx *= 0.98;
    }
    for (let i = nums.length - 1; i >= 0; i--) {
      const n = nums[i];
      n.life -= dt;
      if (n.life <= 0) { nums.splice(i, 1); continue; }
      n.y += n.vy * dt; n.vy *= 0.92;
    }
    for (let i = slashes.length - 1; i >= 0; i--) {
      slashes[i].t += dt;
      if (slashes[i].t >= slashes[i].max) slashes.splice(i, 1);
    }
    for (let i = decoys.length - 1; i >= 0; i--) {
      decoys[i].t += dt;
      if (decoys[i].t >= decoys[i].max) decoys.splice(i, 1);
    }

    /* 时间驱动的刷怪队列 */
    waveClock += dt;
    if (pending.length) {
      for (let i = pending.length - 1; i >= 0; i--) {
        const p = pending[i];
        if (p.at <= waveClock) {
          spawnEnemy(p.type, cam.x + p.dir * p.dist);
          pending.splice(i, 1);
        }
      }
      spawnQueue = pending.length;
    }

    /* 场景段落切换提示 */
    const sec = sectionIndex(cam.x);
    if (sec !== lastSection) {
      if (lastSection !== -1) showBanner(["老街", "商业街", "桥下", "BOSS 街区"][sec]);
      lastSection = sec;
      el.waveSub.textContent = sectionName(cam.x);
    }

    /* 波次推进 */
    if (waveDelay > 0) {
      waveDelay -= dt;
      if (waveDelay <= 0) startWave(wave + 1);
    } else if (!enemies.length && spawnQueue <= 0 && wave > 0) {
      waveDelay = 1.6;
      el.waveSub.textContent = "下一波…";
      score += 120;
    }

    el.waveSub.textContent = enemies.some((e) => e.boss) ? "击败守卫" : sectionName(cam.x);
  }

  function updateMelee(e, dt, dist) {
    if (e.state === "chase") {
      if (dist > e.range) e.x += e.facing * e.speed * dt;
      else { e.state = "wind"; e.windT = 0; }
    } else if (e.state === "wind") {
      e.windT += dt;
      if (e.windT >= e.wind) {
        e.state = "strike";
        e.strikeT = 0;
        const box = {
          x: e.facing > 0 ? e.x : e.x - 64 * SCALE,
          y: e.y - e.h,
          w: 64 * SCALE, h: e.h,
        };
        if (rectHit(box, playerBox())) hurtPlayer(e.dmg, e.x);
        for (let i = 0; i < 8; i++) {
          parts.push({ x: e.x + e.facing * 30, y: e.y - e.h * 0.6, vx: e.facing * rand(60, 200), vy: rand(-80, 40), life: 0.25, max: 0.25, r: rand(1, 3), color: e.accent });
        }
      }
    } else if (e.state === "strike") {
      e.strikeT += dt;
      if (e.strikeT > 0.18) { e.state = "recover"; e.recoverT = 0.42; }
    } else if (e.state === "recover") {
      e.recoverT -= dt;
      if (e.recoverT <= 0) {
        e.state = Math.random() < 0.3 ? "retreat" : "chase";
        e.retreatT = rand(0.3, 0.6);
      }
    } else if (e.state === "retreat") {
      e.retreatT -= dt;
      e.x -= e.facing * e.speed * 0.6 * dt;
      if (e.retreatT <= 0) e.state = "chase";
    }
  }

  function updateThrower(e, dt, dist) {
    const want = 230 * SCALE;
    if (dist > want + 20) e.x += e.facing * e.speed * dt;
    else if (dist < want - 60) e.x -= e.facing * e.speed * dt;
    e.shootCd -= dt;
    if (e.shootCd <= 0) {
      e.shootCd = rand(1.8, 2.6);
      const a = Math.atan2((P.y - P.h * 0.55) - (e.y - e.h * 0.62), P.x - e.x);
      eshots.push({
        x: e.x + e.facing * 22, y: e.y - e.h * 0.62,
        vx: Math.cos(a) * 420, vy: Math.sin(a) * 420,
        r: 7 * SCALE, dmg: 9, life: 2.4, spin: 0,
      });
    }
  }

  function updateBoss(e, dt, dist) {
    e.specialT -= dt;
    e.atkCd -= dt;

    if (e.special === "none") {
      if (dist > e.range) e.x += e.facing * e.speed * dt;
      if (e.atkCd <= 0 && dist < e.range + 20) {
        e.special = "slam"; e.specialT = 0.55;
      } else if (e.specialT <= 0) {
        e.special = "charge"; e.specialT = 0.4;
      }
    } else if (e.special === "slam") {
      e.specialT -= dt;
      if (e.specialT <= 0) {
        const cx = e.x + e.facing * 70 * SCALE;
        damageArea(cx, GY - 20, 120 * SCALE, e.dmg, 500);
        if (Math.abs(P.x - cx) < 130 * SCALE && P.y > GY - 90) hurtPlayer(e.dmg, e.x);
        shake = Math.max(shake, 14);
        for (let i = 0; i < 26; i++) {
          parts.push({ x: cx + rand(-80, 80), y: GY - rand(0, 20), vx: rand(-260, 260), vy: rand(-320, -40), life: rand(0.3, 0.7), max: 0.7, r: rand(1.5, 5), color: "#ffb15c" });
        }
        e.special = "none"; e.atkCd = rand(2.2, 3.2); e.specialT = rand(2.6, 4);
      }
    } else if (e.special === "charge") {
      e.specialT -= dt;
      if (e.specialT <= 0) {
        e.special = "charging"; e.chargeLeft = 0.5; e.vx = e.facing * 900;
      }
    } else if (e.special === "charging") {
      e.x += e.facing * 780 * dt;
      e.chargeLeft -= dt;
      if (rectHit({ x: e.x - e.w / 2, y: e.y - e.h, w: e.w, h: e.h }, playerBox())) hurtPlayer(e.dmg, e.x);
      for (let i = 0; i < 3; i++) {
        parts.push({ x: e.x - e.facing * 20, y: e.y - rand(10, e.h), vx: -e.facing * rand(60, 160), vy: rand(-60, 60), life: 0.3, max: 0.3, r: rand(1.5, 4), color: "#ff8a5c" });
      }
      if (e.chargeLeft <= 0) { e.special = "none"; e.specialT = rand(3, 4.5); e.atkCd = 1.5; }
    }
  }

  /* ── 渲染 ────────────────────────────────────────────── */
  const SX = (wx, p = 1) => wx - cam.x * p + W / 2;

  function render() {
    const pal = paletteAt(cam.x);
    const sx = shake > 0 ? rand(-shake, shake) : 0;
    const sy = shake > 0 ? rand(-shake, shake) : 0;

    drawSky(pal);
    drawFar(pal);
    drawMid(pal);

    ctx.save();
    ctx.translate(sx, sy);

    drawGround(pal);
    drawProps(pal);
    for (const d of decoys) drawDecoy(d);
    for (const e of enemies) drawEnemy(e);
    for (const s of shots) drawShuriken(s, "#e6f9ff");
    for (const b of eshots) drawShuriken(b, "#ffb0c8");
    drawPlayer();
    for (const s of slashes) drawSlash(s);
    drawParticles();
    drawNums();

    ctx.restore();

    drawForeground(pal);

    if (hitFlash > 0) {
      ctx.fillStyle = `rgba(255,60,40,${hitFlash * 0.45})`;
      ctx.fillRect(0, 0, W, H);
    }

    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, W, H);

    for (const e of enemies) if (e.boss || e.hp < e.maxHp) drawEnemyBar(e);

  }

  function drawSky(pal) {
    const g = ctx.createLinearGradient(0, 0, 0, GY + 4);
    g.addColorStop(0, rgb(pal.skyTop));
    g.addColorStop(0.62, rgb(pal.skyBottom));
    g.addColorStop(1, rgb(pal.sun, 0.95));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, GY + 4);

    // 太阳（远景，几乎不动）
    const sunX = W * 0.7 - (cam.x * 0.04) % (W * 2);
    const sunY = GY - H * 0.26;
    const sunR = Math.min(W, H) * 0.07;
    const gg = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, sunR * 2.8);
    gg.addColorStop(0, rgb(pal.sun, 0.9));
    gg.addColorStop(0.4, rgb(pal.sun, 0.28));
    gg.addColorStop(1, rgb(pal.sun, 0));
    ctx.fillStyle = gg;
    ctx.beginPath(); ctx.arc(sunX, sunY, sunR * 2.8, 0, TAU); ctx.fill();
    ctx.fillStyle = rgb(pal.sun, 0.95);
    ctx.beginPath(); ctx.arc(sunX, sunY, sunR, 0, TAU); ctx.fill();
  }

  function drawFar(pal) {
    const p = 0.12;
    const step = 190;
    const ox = cam.x * p;
    const i0 = Math.floor((ox - W / 2) / step) - 1;
    for (let i = i0; i < i0 + Math.ceil(W / step) + 3; i++) {
      const r = mulberry32(hash2(i, 91));
      const x = i * step - ox + W / 2;
      const w = 70 + r() * 90;
      const hgt = 120 + r() * 220;
      ctx.fillStyle = rgb(pal.far, 0.62);
      ctx.fillRect(x, GY - hgt, w, hgt);
      // 亮着的窗
      ctx.fillStyle = rgb(pal.sun, 0.18);
      for (let wy = GY - hgt + 16; wy < GY - 26; wy += 26) {
        for (let wx = x + 10; wx < x + w - 12; wx += 22) {
          if (r() < 0.45) ctx.fillRect(wx, wy, 7, 10);
        }
      }
    }
  }

  function drawMid(pal) {
    const p = 0.4;
    const step = 250;
    const ox = cam.x * p;
    const i0 = Math.floor((ox - W / 2) / step) - 1;
    const sec = sectionIndex(cam.x);

    for (let i = i0; i < i0 + Math.ceil(W / step) + 3; i++) {
      const r = mulberry32(hash2(i, 37));
      const x = i * step - ox + W / 2;
      const w = 150 + r() * 120;
      const hgt = 120 + r() * 190;

      ctx.fillStyle = rgb(pal.mid, 0.96);
      ctx.fillRect(x, GY - hgt, w, hgt);

      if (sec === 0) {
        // 老街：斜顶 + 招牌
        ctx.beginPath();
        ctx.moveTo(x - 14, GY - hgt);
        ctx.lineTo(x + w / 2, GY - hgt - 30);
        ctx.lineTo(x + w + 14, GY - hgt);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = rgb(pal.sun, 0.30);
        ctx.fillRect(x + 18, GY - hgt + 30, 26, 30);
        ctx.fillRect(x + w - 46, GY - hgt + 30, 26, 30);
        ctx.fillStyle = rgb(pal.accent, 0.55);
        ctx.fillRect(x + w * 0.34, GY - hgt + 74, 52, 14);
        // 灯笼
        const g = ctx.createRadialGradient(x + w * 0.2, GY - hgt + 60, 0, x + w * 0.2, GY - hgt + 60, 60);
        g.addColorStop(0, rgb(pal.accent, 0.35));
        g.addColorStop(1, rgb(pal.accent, 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x + w * 0.2, GY - hgt + 60, 60, 0, TAU);
        ctx.fill();
      } else if (sec === 1) {
        // 商业街：大窗 + 雨棚 + 霓虹
        for (let wy = GY - hgt + 26; wy < GY - 90; wy += 46) {
          for (let wx = x + 16; wx < x + w - 26; wx += 42) {
            ctx.fillStyle = r() < 0.5 ? rgb(pal.sun, 0.34) : rgb(pal.near, 0.6);
            ctx.fillRect(wx, wy, 26, 28);
          }
        }
        ctx.fillStyle = rgb(pal.accent, 0.75);
        ctx.fillRect(x + 10, GY - 92, w - 20, 16);
        ctx.fillStyle = rgb(pal.near, 0.95);
        ctx.fillRect(x + 10, GY - 76, w - 20, 66);
        ctx.fillStyle = rgb(pal.sun, 0.5);
        ctx.fillRect(x + 26, GY - 58, w - 52, 34);
        // 霓虹条
        ctx.fillStyle = rgb(pal.accent, 0.55);
        ctx.fillRect(x + w - 22, GY - hgt + 20, 6, hgt - 120);
      } else if (sec === 2) {
        // 桥下：水泥柱 + 横梁
        ctx.fillStyle = rgb(pal.mid, 0.96);
        ctx.fillRect(x + 10, GY - hgt, 34, hgt);
        ctx.fillRect(x + w - 44, GY - hgt, 34, hgt);
        ctx.fillRect(x, GY - hgt, w, 34);
        ctx.fillStyle = rgb(pal.near, 0.5);
        ctx.fillRect(x, GY - hgt + 34, w, 10);
      } else {
        // BOSS 街区：烧着的楼 + 红光
        for (let wy = GY - hgt + 24; wy < GY - 60; wy += 40) {
          for (let wx = x + 14; wx < x + w - 24; wx += 38) {
            ctx.fillStyle = r() < 0.5 ? rgb(pal.accent, 0.45) : "rgba(20,6,8,.85)";
            ctx.fillRect(wx, wy, 22, 24);
          }
        }
        const g = ctx.createRadialGradient(x + w * 0.5, GY - 40, 0, x + w * 0.5, GY - 40, 160);
        g.addColorStop(0, rgb(pal.accent, 0.28));
        g.addColorStop(1, rgb(pal.accent, 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x + w * 0.5, GY - 40, 160, 0, TAU);
        ctx.fill();
      }
    }

    // 街灯（中景，跟着 0.4 视差）
    const lstep = 320;
    const l0 = Math.floor((ox - W / 2) / lstep) - 1;
    for (let i = l0; i < l0 + Math.ceil(W / lstep) + 2; i++) {
      const x = i * lstep - ox + W / 2;
      const g = ctx.createRadialGradient(x, GY - 120, 0, x, GY - 120, 90);
      g.addColorStop(0, rgb(pal.sun, 0.22));
      g.addColorStop(1, rgb(pal.sun, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, GY - 120, 90, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = rgb(pal.near, 0.9);
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(x, GY);
      ctx.lineTo(x, GY - 150);
      ctx.stroke();
      ctx.fillStyle = rgb(pal.sun, 0.85);
      ctx.beginPath();
      ctx.arc(x, GY - 152, 5, 0, TAU);
      ctx.fill();
    }
  }

  function drawGround(pal) {
    const g0 = pal.ground;

    // 人行道
    const g = ctx.createLinearGradient(0, GY, 0, GY + 62);
    g.addColorStop(0, rgb(g0));
    g.addColorStop(1, rgb([g0[0] * 0.8, g0[1] * 0.78, g0[2] * 0.74]));
    ctx.fillStyle = g;
    ctx.fillRect(0, GY, W, 62);

    // 砖缝
    const step = 48;
    const ox = cam.x % step;
    ctx.strokeStyle = "rgba(0,0,0,.16)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = -ox - step; x < W + step; x += step) {
      ctx.moveTo(x, GY);
      ctx.lineTo(x - 10, GY + 62);
    }
    ctx.moveTo(0, GY + 31);
    ctx.lineTo(W, GY + 31);
    ctx.stroke();

    // 路缘
    ctx.fillStyle = "rgba(255,242,214,.34)";
    ctx.fillRect(0, GY - 3, W, 3);

    // 路面
    const road = [g0[0] * 0.46, g0[1] * 0.46, g0[2] * 0.5];
    const rg = ctx.createLinearGradient(0, GY + 62, 0, H);
    rg.addColorStop(0, rgb(road));
    rg.addColorStop(1, rgb([road[0] * 0.66, road[1] * 0.66, road[2] * 0.7]));
    ctx.fillStyle = rg;
    ctx.fillRect(0, GY + 62, W, Math.max(0, H - GY - 62));

    // 车道虚线
    const dash = 140;
    const dx = cam.x % dash;
    ctx.fillStyle = "rgba(255,214,150,.38)";
    for (let x = -dx - dash; x < W + dash; x += dash) {
      ctx.fillRect(x, H - 36, 64, 5);
    }

    // 井盖 / 补丁
    const patch = 520;
    const px = cam.x % patch;
    for (let i = -1; i < Math.ceil(W / patch) + 2; i++) {
      const x = i * patch - px;
      const r = mulberry32(hash2(i, 5));
      ctx.fillStyle = "rgba(0,0,0,.18)";
      ctx.beginPath();
      ctx.ellipse(x + r() * 200, GY + 90 + r() * 40, 26, 9, 0, 0, TAU);
      ctx.fill();
    }
  }

  function drawProps(pal) {
    for (const c of chunks.values()) {
      for (const d of c.props) {
        const x = SX(d.x);
        if (x < -80 || x > W + 80) continue;
        drawProp(d, x, pal);
      }
    }
  }

  function drawProp(d, x, pal) {
    if (d.type === "grass") {
      ctx.strokeStyle = "rgba(120,120,80,.55)";
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      for (let i = 0; i < 4; i++) {
        const a = -Math.PI / 2 + (i - 1.5) * 0.26 + Math.sin(d.seed) * 0.2;
        ctx.moveTo(x, GY);
        ctx.lineTo(x + Math.cos(a) * d.h * 0.7, GY + Math.sin(a) * d.h * 0.7);
      }
      ctx.stroke();
    } else if (d.type === "stone") {
      ctx.fillStyle = "rgba(70,62,54,.9)";
      ctx.beginPath();
      ctx.ellipse(x, GY + 4, d.w * 0.4, d.w * 0.2, 0, 0, TAU);
      ctx.fill();
    } else if (d.type === "lantern") {
      const g = ctx.createRadialGradient(x, GY - d.h - 6, 0, x, GY - d.h - 6, 100);
      g.addColorStop(0, "rgba(255,200,130,.34)");
      g.addColorStop(1, "rgba(255,200,130,0)");
      ctx.fillStyle = g;
      ctx.fillRect(x - 100, GY - d.h - 110, 200, 200);
      ctx.strokeStyle = "rgba(52,40,32,.95)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x, GY);
      ctx.lineTo(x, GY - d.h);
      ctx.stroke();
      ctx.fillStyle = "rgba(255,206,140,.95)";
      ctx.beginPath();
      ctx.arc(x, GY - d.h, 4.5, 0, TAU);
      ctx.fill();
    } else if (d.type === "stake") {
      // 消火栓
      ctx.fillStyle = "rgba(176,54,42,.95)";
      ctx.fillRect(x - 5, GY - 20, 10, 20);
      ctx.beginPath();
      ctx.arc(x, GY - 22, 6, 0, TAU);
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,.2)";
      ctx.fillRect(x - 5, GY - 14, 10, 3);
    } else if (d.type === "flowers") {
      // 垃圾桶
      ctx.fillStyle = "rgba(44,56,52,.95)";
      ctx.fillRect(x - 9, GY - 24, 18, 24);
      ctx.fillStyle = "rgba(90,110,100,.9)";
      ctx.fillRect(x - 11, GY - 28, 22, 5);
    } else {
      // 长椅
      ctx.fillStyle = "rgba(88,58,36,.95)";
      ctx.fillRect(x - 22, GY - 16, 44, 7);
      ctx.fillRect(x - 22, GY - 24, 44, 6);
      ctx.fillStyle = "rgba(40,30,24,.95)";
      ctx.fillRect(x - 18, GY - 12, 4, 12);
      ctx.fillRect(x + 14, GY - 12, 4, 12);
    }
  }

  function drawForeground(pal) {
    const p = 1.16;

    // 护栏
    const step = 96;
    const ox = (cam.x * p) % step;
    const y = H - 24;
    ctx.strokeStyle = "rgba(28,18,14,.88)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.moveTo(0, y - 18);
    ctx.lineTo(W, y - 18);
    for (let x = -ox; x < W + step; x += step) {
      ctx.moveTo(x, y - 26);
      ctx.lineTo(x, y + 6);
    }
    ctx.stroke();

    // 灌木
    for (const c of chunks.values()) {
      for (const d of c.fg) {
        const x = SX(d.x, p);
        if (x < -180 || x > W + 180) continue;
        if (d.type === "bush") {
          ctx.fillStyle = "rgba(20,16,12,.95)";
          ctx.beginPath();
          ctx.ellipse(x, H + 4, d.w * 0.6, d.h * 0.42, 0, Math.PI, TAU);
          ctx.fill();
        } else {
          ctx.strokeStyle = "rgba(24,18,14,.95)";
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          for (let i = 0; i < 5; i++) {
            const a = -Math.PI / 2 + (i - 2) * 0.24;
            ctx.moveTo(x + (i - 2) * 8, H + 8);
            ctx.lineTo(x + (i - 2) * 8 + Math.cos(a) * d.h * 0.8, H + 8 + Math.sin(a) * d.h * 0.8);
          }
          ctx.stroke();
        }
      }
    }
  }

  function drawPlayer() {
    const x = SX(P.x), y = P.y;
    const h = P.h, w = P.w;
    const moving = Math.abs(P.vx) > 20 && P.onGround;
    const phase = P.walkT;
    const bob = moving ? Math.abs(Math.sin(phase)) * 2.2 : Math.sin(time * 2) * 0.9;
    const airborne = !P.onGround;

    ctx.fillStyle = "rgba(0,0,0,.3)";
    ctx.beginPath();
    ctx.ellipse(x, GY + 2, w * 0.72, 6, 0, 0, TAU);
    ctx.fill();

    ctx.save();
    ctx.translate(x, y + bob);
    ctx.scale(P.facing, 1);

    const blink = P.invuln > 0 && Math.floor(P.invuln * 18) % 2 === 0;
    ctx.globalAlpha = blink ? 0.55 : 1;

    const hipY = -h * 0.44;
    const shoulderY = -h * 0.7;
    const headY = -h * 0.87;
    const thigh = h * 0.21, shin = h * 0.21;

    const limb = (ox, oy, a1, l1, a2, l2, col, lw) => {
      const kx = ox + Math.cos(a1) * l1;
      const ky = oy + Math.sin(a1) * l1;
      const fx = kx + Math.cos(a1 + a2) * l2;
      const fy = ky + Math.sin(a1 + a2) * l2;
      ctx.strokeStyle = col;
      ctx.lineWidth = lw;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.lineTo(kx, ky);
      ctx.lineTo(fx, fy);
      ctx.stroke();
      return [fx, fy];
    };

    const swing = moving ? Math.sin(phase) : 0;

    // 后腿
    if (airborne) limb(-3, hipY, 1.15, thigh, 1.45, shin, "#1f2a38", 7);
    else limb(-3, hipY, Math.PI / 2 + swing * 0.65, thigh, 0.3 + Math.max(0, swing) * 0.95, shin, "#1f2a38", 7);

    // 围巾
    ctx.fillStyle = "#d8452a";
    const wave = Math.sin(time * 9) * 5;
    const tail = 28 + Math.abs(P.vx) * 0.02;
    ctx.beginPath();
    ctx.moveTo(0, shoulderY + 3);
    ctx.quadraticCurveTo(-tail * 0.55, shoulderY + 5 + wave * 0.6, -tail, shoulderY + 11 + wave);
    ctx.lineTo(-tail + 3, shoulderY + 17 + wave);
    ctx.quadraticCurveTo(-tail * 0.5, shoulderY + 13, 0, shoulderY + 10);
    ctx.closePath();
    ctx.fill();

    // 前腿
    if (airborne) limb(3, hipY, 1.0, thigh, 1.25, shin, "#2b3442", 7);
    else limb(3, hipY, Math.PI / 2 - swing * 0.65, thigh, 0.3 + Math.max(0, -swing) * 0.95, shin, "#2b3442", 7);

    // 身体
    ctx.fillStyle = "#22303f";
    roundRectPath(-w * 0.34, -h * 0.78, w * 0.68, h * 0.36, 6);
    ctx.fill();
    ctx.strokeStyle = "rgba(255,220,180,.28)";
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.fillStyle = "#c94a2a";
    ctx.fillRect(-w * 0.34, -h * 0.5, w * 0.68, 4);

    // 后臂
    const armL = h * 0.17;
    limb(-3, shoulderY, Math.PI / 2 + 0.5 + swing * 0.7, armL * 0.9, 0.5, armL * 0.9, "#1e2a38", 5);

    // 前臂 + 刀
    if (P.atkT > 0) {
      const prog = 1 - P.atkT / (P.atkTotal || 0.24);
      const a = -0.9 + prog * 2.4;
      const hand = limb(4, shoulderY, a, armL, -0.25, armL, "#2b3442", 6);
      ctx.save();
      ctx.translate(hand[0], hand[1]);
      ctx.rotate(a + 0.9);
      ctx.fillStyle = "#dfe9f5";
      ctx.fillRect(0, -1.6, 46, 3.2);
      ctx.fillStyle = "#8a5a33";
      ctx.fillRect(-8, -2, 8, 4);
      ctx.restore();
    } else {
      limb(4, shoulderY, Math.PI / 2 + 0.35 - swing * 0.7, armL, 0.6, armL, "#2b3442", 6);
      ctx.strokeStyle = "#4a5a70";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-6, -h * 0.48);
      ctx.lineTo(-26, -h * 0.28);
      ctx.stroke();
    }

    // 头
    ctx.fillStyle = "#e8c9a8";
    ctx.beginPath();
    ctx.arc(3, headY, h * 0.108, 0, TAU);
    ctx.fill();
    ctx.fillStyle = "#1e2a3d";
    ctx.beginPath();
    ctx.arc(3, headY, h * 0.112, Math.PI * 0.55, Math.PI * 1.7);
    ctx.fill();
    ctx.fillStyle = "#9be8ff";
    ctx.beginPath();
    ctx.arc(8, headY - 1, 1.9, 0, TAU);
    ctx.fill();

    ctx.strokeStyle = "#e8442a";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-8, headY - 6);
    ctx.lineTo(11, headY - 6);
    ctx.stroke();

    ctx.strokeStyle = "#e8442a";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-7, headY - 5);
    ctx.quadraticCurveTo(-18, headY - 2 + Math.sin(time * 7) * 3, -26, headY + 4);
    ctx.stroke();

    ctx.restore();
    ctx.globalAlpha = 1;
  }

  function drawEnemy(e) {
    const x = SX(e.x), y = e.y, h = e.h, w = e.w;
    if (x < -120 || x > W + 120) return;
    const flash = e.hitT > 0;

    ctx.fillStyle = "rgba(0,0,0,.3)";
    ctx.beginPath();
    ctx.ellipse(x, GY + 2, w * 0.7, 5, 0, 0, TAU);
    ctx.fill();

    ctx.save();
    ctx.translate(x, y);
    ctx.scale(e.facing, 1);

    const col = flash ? "#ffffff" : e.color;

    ctx.fillStyle = col;
    roundRectPath(-w * 0.35, -h * 0.8, w * 0.7, h * 0.46, 6);
    ctx.fill();
    ctx.strokeStyle = flash ? "#ffffff" : "rgba(255,196,160,.3)";
    ctx.lineWidth = 1.4;
    ctx.stroke();

    ctx.strokeStyle = col;
    ctx.lineWidth = e.boss ? 9 : 6;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(-4, -h * 0.36);
    ctx.lineTo(-8, -2);
    ctx.moveTo(4, -h * 0.36);
    ctx.lineTo(8, -2);
    ctx.stroke();

    ctx.fillStyle = flash ? "#fff" : "#c9a184";
    ctx.beginPath();
    ctx.arc(2, -h * 0.88, h * (e.boss ? 0.1 : 0.115), 0, TAU);
    ctx.fill();
    ctx.fillStyle = flash ? "#fff" : "#140810";
    ctx.beginPath();
    ctx.arc(2, -h * 0.88, h * (e.boss ? 0.102 : 0.118), -0.15, Math.PI + 0.15);
    ctx.fill();
    ctx.fillStyle = e.accent;
    ctx.beginPath();
    ctx.arc(8, -h * 0.89, e.boss ? 3.4 : 2, 0, TAU);
    ctx.fill();

    if (e.boss) {
      ctx.strokeStyle = "#ffb15c";
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(w * 0.3, -h * 0.5);
      ctx.lineTo(w * 0.75, -h * 0.2);
      ctx.stroke();
    } else if (e.type === "thrower") {
      ctx.fillStyle = "#cfa0ff";
      ctx.beginPath();
      ctx.moveTo(w * 0.4, -h * 0.58);
      ctx.lineTo(w * 0.62, -h * 0.64);
      ctx.lineTo(w * 0.52, -h * 0.5);
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.strokeStyle = "rgba(160,180,200,.55)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(w * 0.3, -h * 0.52);
      ctx.lineTo(w * 0.6, -h * 0.3);
      ctx.stroke();
    }

    if (e.state === "wind") {
      ctx.fillStyle = `rgba(255,90,60,${0.35 + Math.sin(time * 30) * 0.2})`;
      ctx.beginPath();
      ctx.arc(0, -h * 0.5, 6, 0, TAU);
      ctx.fill();
    }
    if (e.special === "slam") {
      ctx.strokeStyle = `rgba(255,80,60,${0.5 + Math.sin(time * 24) * 0.3})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(w * 0.9, -6, 70 * SCALE, 14 * SCALE, 0, 0, TAU);
      ctx.stroke();
    }

    ctx.restore();
  }

  function drawEnemyBar(e) {
    const x = SX(e.x);
    if (x < -80 || x > W + 80) return;
    const w = Math.max(34, e.w * 0.9);
    const y = e.y - e.h - 12;
    ctx.fillStyle = "rgba(0,0,0,.45)";
    ctx.fillRect(x - w / 2, y, w, 4);
    ctx.fillStyle = e.boss ? "#ff5a72" : e.accent;
    ctx.fillRect(x - w / 2, y, w * Math.max(0, e.hp / e.maxHp), 4);
  }

  function drawShuriken(s, color) {
    const x = SX(s.x);
    ctx.save();
    ctx.translate(x, s.y);
    ctx.rotate(s.spin || 0);
    ctx.fillStyle = color;
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU;
      ctx.lineTo(Math.cos(a) * s.r * 1.5, Math.sin(a) * s.r * 1.5);
      ctx.lineTo(Math.cos(a + 0.4) * s.r * 0.5, Math.sin(a + 0.4) * s.r * 0.5);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function drawDecoy(d) {
    const x = SX(d.x);
    const a = 1 - d.t / d.max;
    ctx.globalAlpha = a * 0.9;
    ctx.fillStyle = "#8a5a33";
    ctx.fillRect(x - 8, d.y - 40, 16, 40);
    ctx.fillStyle = "#e8442a";
    ctx.fillRect(x - 8, d.y - 42, 16, 4);
    ctx.globalAlpha = 1;
  }

  function drawSlash(s) {
    const t = s.t / s.max;
    const x = SX(s.x);
    ctx.save();
    ctx.globalAlpha = 1 - t;
    ctx.translate(x, s.y);
    ctx.scale(s.facing, 1);

    if (s.idx === 9) {
      ctx.strokeStyle = "#ffd88a";
      ctx.lineWidth = 6 * (1 - t * 0.5);
      ctx.beginPath();
      ctx.arc(0, 0, 46 + t * 70, 0, TAU);
      ctx.stroke();
      ctx.strokeStyle = "rgba(255,255,255,.75)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 30 + t * 80, 0, TAU);
      ctx.stroke();
    } else {
      const big = s.idx === 3;
      const r = big ? 92 : 74;
      const start = -1.0 + t * 0.4;
      const end = 0.7 + t * 0.5;
      ctx.beginPath();
      ctx.arc(10, 0, r, start, end);
      ctx.strokeStyle = big ? "rgba(255,225,160,.95)" : "rgba(255,244,224,.9)";
      ctx.lineWidth = big ? 7 : 4.5;
      ctx.lineCap = "round";
      ctx.stroke();
    }
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  function drawParticles() {
    for (const p of parts) {
      const a = Math.max(0, p.life / p.max);
      ctx.globalAlpha = a;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(SX(p.x), p.y, p.r * (0.5 + a * 0.7), 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawNums() {
    ctx.textAlign = "center";
    for (const n of nums) {
      const a = Math.max(0, n.life / n.max);
      ctx.globalAlpha = a;
      ctx.fillStyle = n.crit ? "#ffd166" : "#fff6e8";
      ctx.font = `${n.crit ? 800 : 600} ${n.crit ? 20 : 14}px Inter, "PingFang SC", sans-serif`;
      ctx.fillText(n.text, SX(n.x), n.y);
    }
    ctx.globalAlpha = 1;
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

  /* ── HUD ─────────────────────────────────────────────── */
  function popCombo() {
    el.combo.classList.remove("is-pop");
    void el.combo.offsetWidth;
    el.combo.classList.add("is-pop");
  }

  function updateHud() {
    el.hpFill.style.width = (Math.max(0, P.hp / P.maxHp) * 100).toFixed(1) + "%";
    el.hpText.textContent = `${Math.ceil(P.hp)} / ${P.maxHp}`;
    el.enFill.style.width = ((P.energy / P.maxEnergy) * 100).toFixed(1) + "%";
    el.enText.textContent = String(Math.floor(P.energy));

    el.combo.querySelector("b").textContent = String(combo);
    el.combo.classList.toggle("is-hot", combo >= 10);

    for (const k in SKILL) {
      const node = el.skills[k];
      if (!node) continue;
      const cd = P.cd[k] || 0;
      const s = SKILL[k];
      node.querySelector("i").style.height = cd > 0 ? `${(cd / s.cd) * 100}%` : "0%";
      node.classList.toggle("is-ready", cd <= 0 && P.energy >= s.cost);
      node.classList.toggle("is-nocost", P.energy < s.cost);
    }
  }

  /* ── 流程 ────────────────────────────────────────────── */
  let last = 0, raf = 0;

  function loop(ts) {
    const dt = Math.min((ts - last) / 1000 || 0, 0.045);
    last = ts;
    if (state === "playing") { update(dt); updateHud(); }
    else if (state === "tutorial") time += dt * 0.2;
    render();
    raf = requestAnimationFrame(loop);
  }

  function showBanner(text) {
    el.banner.textContent = text;
    el.banner.classList.add("is-on");
    clearTimeout(showBanner._t);
    showBanner._t = setTimeout(() => el.banner.classList.remove("is-on"), 1300);
  }

  function reset() {
    time = 0; hits = 0; kills = 0; score = 0; combo = 0; comboTimer = 0;
    maxCombo = 0; shake = 0; hitFlash = 0; wave = 0; waveDelay = 0; spawnQueue = 0;
    outcome = null; runId++; lastSection = -1; pending = []; waveClock = 0;
    enemies = []; shots = []; eshots = []; parts = []; nums = []; slashes = []; decoys = [];
    enemyPool.length = 0;
    chunks.clear();
    P = makePlayer();
    P.x = 0;
    cam.x = 0;
    updateChunks(true);
    el.waveText.textContent = "第 1 波";
    el.waveSub.textContent = sectionName(0);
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
    startWave(1);
  }

  function togglePause() {
    if (state === "playing") { state = "paused"; el.pause.classList.add("is-open"); }
    else if (state === "paused") { state = "playing"; last = performance.now(); el.pause.classList.remove("is-open"); }
  }

  function endGame() {
    if (state === "over") return;
    state = "over";
    el.resultKicker.textContent = "GAME OVER";
    el.resultTitle.textContent = "愿望没许成";
    el.rScore.textContent = String(score);
    el.rCombo.textContent = String(maxCombo);
    el.rWave.textContent = String(wave);
    el.rTime.textContent = fmtTime(time);
    el.rNote.textContent = `走到 ${Math.round(cam.x)} 米 · ${sectionName(cam.x)}`;
    el.result.classList.add("is-open");
    el.pause.classList.remove("is-open");
  }

  function restart() {
    reset();
    state = "playing";
    last = performance.now();
    startWave(1);
  }

  function fmtTime(s) {
    s = Math.floor(s);
    return String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
  }

  /* ── 输入 ────────────────────────────────────────────── */
  const keys = new Set();
  const ACTIONS = {
    attack: () => doAttack(),
    jump: () => doJump(),
    dash: () => doDash(),
    shuriken: () => doSkill("shuriken"),
    whirl: () => doSkill("whirl"),
    sub: () => doSkill("sub"),
  };

  addEventListener("keydown", (e) => {
    const k = e.key.toLowerCase();
    if (["arrowleft", "arrowright", "arrowup", "arrowdown", " "].includes(k)) e.preventDefault();
    if (["a", "arrowleft", "d", "arrowright"].includes(k)) { keys.add(k); return; }
    if (k === " " || k === "escape") { togglePause(); return; }
    if (k === "r" && state === "over") { restart(); return; }
    if (state !== "playing") return;
    if (k === "j") doAttack();
    else if (k === "k") doJump();
    else if (k === "l") doDash();
    else if (k === "u") doSkill("shuriken");
    else if (k === "i") doSkill("whirl");
    else if (k === "o") doSkill("sub");
  });
  addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));
  addEventListener("blur", () => keys.clear());

  document.querySelectorAll(".touch [data-key]").forEach((btn) => {
    const key = btn.dataset.key;
    const isDir = key === "left" || key === "right";
    const down = (e) => {
      e.preventDefault();
      btn.classList.add("is-down");
      if (isDir) keys.add(key === "left" ? "arrowleft" : "arrowright");
      else if (ACTIONS[key]) ACTIONS[key]();
    };
    const up = (e) => {
      e.preventDefault();
      btn.classList.remove("is-down");
      if (isDir) keys.delete(key === "left" ? "arrowleft" : "arrowright");
    };
    btn.addEventListener("pointerdown", down);
    btn.addEventListener("pointerup", up);
    btn.addEventListener("pointercancel", up);
    btn.addEventListener("pointerleave", up);
  });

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
  resize();
  P = makePlayer();
  P.x = 0;
  cam.x = 0;
  updateChunks(true);
  updateHud();
  last = performance.now();
  raf = requestAnimationFrame(loop);

  /* ── 调试 ────────────────────────────────────────────── */
  window.__wish = {
    get state() { return state; },
    get wave() { return wave; },
    get enemies() { return enemies; },
    get player() { return P; },
    get cam() { return cam; },
    get score() { return score; },
    get combo() { return combo; },
    get maxCombo() { return maxCombo; },
    get chunks() { return chunks; },
    get counts() { return { enemies: enemies.length, pooled: enemyPool.length, chunks: chunks.size, shots: shots.length, parts: parts.length }; },
    start: startGame,
    restart,
    teleport(x) { P.x = x; cam.x = x; updateChunks(true); },
    attack: doAttack,
    jump: doJump,
    dash: doDash,
    skill: doSkill,
    hurt(n) { hurtPlayer(n, P.x + 10); },
    spawn(type, n = 1) { for (let i = 0; i < n; i++) spawnEnemy(type, P.x + rand(-80, 80)); },
    clearWave() { enemies.slice().forEach((e) => hurtEnemy(e, 9999, 0, false)); },
    gotoWave(n) { enemies = []; pending = []; spawnQueue = 0; waveDelay = 0; runId++; state = "playing"; startWave(n); },
    simulate(sec, dir = 1) {
      const n = Math.round(sec * 60);
      const stepX = (dir * P.speed * SCALE) / 60;
      for (let i = 0; i < n; i++) {
        if (state !== "playing") break;
        P.x += stepX;
        keys.add(dir > 0 ? "d" : "a");
        update(1 / 60);
        keys.clear();
      }
      return {
        x: Math.round(P.x), cam: Math.round(cam.x), wave,
        chunks: chunks.size, enemies: enemies.length, pooled: enemyPool.length, pending: pending.length, waveDelay: +waveDelay.toFixed(2),
        shots: shots.length, parts: parts.length, hp: Math.round(P.hp),
      };
    },
    togglePause,
  };
})();
