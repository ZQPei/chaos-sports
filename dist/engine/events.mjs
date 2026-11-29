import { EVENT_MAP, PLACEMENT_POINTS, clamp, dist, normalize } from './constants.mjs';

const r1 = n => Math.round(n * 10) / 10;
const r2 = n => Math.round(n * 100) / 100;

function makeRng(seed) {
  let s = (seed >>> 0) || 0x9e3779b9;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function basePlayer(member, x, y, angle = 0) {
  return {
    id: member.id,
    name: member.name,
    avatar: member.avatar,
    color: member.color,
    isBot: Boolean(member.isBot),
    x,
    y,
    vx: 0,
    vy: 0,
    z: 0,
    vz: 0,
    angle,
    radius: 20,
    alive: true,
    finished: false,
    finishTime: null,
    elimOrder: 0,
    score: 0,
    dashCd: 0,
    dashTimer: 0,
    stunTimer: 0,
    boostTimer: 0,
    giantTimer: 0,
    invulnTimer: 0,
    item: null,
    hasBomb: false,
    bombGrace: 0,
    lastHitBy: null,
    lastHitTime: 0,
    spin: 0,
    stats: {
      slips: 0,
      knockouts: 0,
      bombPasses: 0,
      goals: 0,
      coins: 0,
      hurdlesCleared: 0,
    },
  };
}

function resolveCircleBounce(a, b, restitution = 0.85, extraPush = 0) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const minDist = a.radius + b.radius;
  const d = Math.hypot(dx, dy);
  if (d >= minDist || d < 0.0001) return null;

  const nx = dx / d;
  const ny = dy / d;
  const overlap = minDist - d;
  const aMass = a.giantTimer > 0 ? 1.8 : 1;
  const bMass = b.giantTimer > 0 ? 1.8 : 1;
  const totalMass = aMass + bMass;

  a.x -= nx * overlap * (bMass / totalMass);
  a.y -= ny * overlap * (bMass / totalMass);
  b.x += nx * overlap * (aMass / totalMass);
  b.y += ny * overlap * (aMass / totalMass);

  const rvx = b.vx - a.vx;
  const rvy = b.vy - a.vy;
  const velAlongNormal = rvx * nx + rvy * ny;
  if (velAlongNormal < 0 || extraPush > 0) {
    const j = (-(1 + restitution) * Math.min(velAlongNormal, 0)) / (1 / aMass + 1 / bMass);
    const ix = (j + extraPush) * nx;
    const iy = (j + extraPush) * ny;
    a.vx -= ix / aMass;
    a.vy -= iy / aMass;
    b.vx += ix / bMass;
    b.vy += iy / bMass;
  }

  return { nx, ny, impact: Math.abs(velAlongNormal) + extraPush };
}

// =========================================================
// Event 1: 香蕉跨栏冲刺 (hurdle_dash)
// =========================================================
function createHurdleDash(members, rng) {
  const meta = EVENT_MAP.hurdle_dash;
  const laneTop = 76;
  const laneBottom = meta.worldHeight - 54;
  const laneSpan = laneBottom - laneTop;
  const count = members.length;

  const players = members.map((m, idx) => {
    const frac = count === 1 ? 0.5 : idx / (count - 1);
    const y = laneTop + 26 + frac * (laneSpan - 52);
    return basePlayer(m, 110, y, 0);
  });

  const hurdles = [];
  const pads = [];
  const muds = [];
  const boxes = [];
  const bananas = [];
  let nextObjId = 1;

  // Generate track obstacles from x=460 to x=3280
  for (let x = 480; x <= 3260; x += 280) {
    const gapLane = Math.floor(rng() * 3); // 0 top, 1 mid, 2 bot
    const segH = laneSpan / 3;
    for (let lane = 0; lane < 3; lane++) {
      if (lane === gapLane && rng() < 0.45) continue;
      const y = laneTop + lane * segH + 14 + rng() * 14;
      const h = segH - 28;
      hurdles.push({
        id: nextObjId++,
        x: x + (rng() - 0.5) * 45,
        y,
        w: 22,
        h,
        clearedBy: new Set(),
      });
    }

    // Add boost pads or mud between hurdles
    const midX = x + 140 + (rng() - 0.5) * 35;
    if (midX < 3320) {
      const padY = laneTop + 25 + rng() * (laneSpan - 80);
      pads.push({ id: nextObjId++, x: midX, y: padY, w: 66, h: 42 });

      const mudY = laneTop + 25 + ((padY - laneTop + laneSpan * 0.48) % (laneSpan - 85));
      muds.push({ id: nextObjId++, x: midX + 20, y: mudY, rx: 46, ry: 28 });
    }

    // Add mystery item boxes every other segment
    if ((Math.round((x - 480) / 280) % 2) === 0 && x < 3100) {
      const boxCount = 2;
      for (let b = 0; b < boxCount; b++) {
        const by = laneTop + 45 + ((b + 0.5) / boxCount) * (laneSpan - 90) + (rng() - 0.5) * 30;
        boxes.push({
          id: nextObjId++,
          x: x - 115,
          y: clamp(by, laneTop + 26, laneBottom - 26),
          active: true,
          respawn: 0,
        });
      }
    }
  }

  return {
    eventId: 'hurdle_dash',
    worldWidth: meta.worldWidth,
    worldHeight: meta.worldHeight,
    finishX: 3420,
    laneTop,
    laneBottom,
    elapsed: 0,
    timeLeft: meta.duration,
    firstFinishTime: null,
    finishedCount: 0,
    players,
    hurdles,
    pads,
    muds,
    boxes,
    bananas,
    nextObjId,
    fx: [],
    over: false,
    rng,
  };
}

function stepHurdleDash(state, inputs, dt) {
  const { players, hurdles, pads, muds, boxes, bananas, fx, rng } = state;

  for (const box of boxes) {
    if (!box.active) {
      box.respawn -= dt;
      if (box.respawn <= 0) box.active = true;
    }
  }

  for (const b of bananas) {
    b.ttl -= dt;
  }
  state.bananas = bananas.filter(b => b.ttl > 0 && !b.used);

  for (const p of players) {
    if (p.finished) {
      // Coast gently after crossing finish line
      p.vx *= 0.92;
      p.vy *= 0.9;
      p.x = Math.min(state.worldWidth - 36, p.x + p.vx * dt);
      p.y = clamp(p.y + p.vy * dt, state.laneTop + p.radius, state.laneBottom - p.radius);
      continue;
    }

    const inp = inputs[p.id] || {};
    p.dashCd = Math.max(0, p.dashCd - dt);
    p.dashTimer = Math.max(0, p.dashTimer - dt);
    p.stunTimer = Math.max(0, p.stunTimer - dt);
    p.boostTimer = Math.max(0, p.boostTimer - dt);
    p.invulnTimer = Math.max(0, p.invulnTimer - dt);

    // Jump physics
    if (p.z > 0 || p.vz > 0) {
      p.vz -= 1250 * dt;
      p.z += p.vz * dt;
      if (p.z <= 0) {
        p.z = 0;
        p.vz = 0;
      }
    }

    if (p.stunTimer > 0) {
      p.spin += 14 * dt;
      p.vx *= Math.pow(0.25, dt);
      p.vy *= Math.pow(0.25, dt);
    } else {
      p.spin = 0;
      let dx = clamp(Number(inp.dx) || 0, -1, 1);
      let dy = clamp(Number(inp.dy) || 0, -1, 1);
      const n = normalize(dx, dy);
      if (n.len > 1) { dx = n.x; dy = n.y; }

      // Mud check (only when grounded)
      let inMud = false;
      if (p.z < 6 && p.boostTimer <= 0) {
        for (const m of muds) {
          const ex = (p.x - m.x) / m.rx;
          const ey = (p.y - m.y) / m.ry;
          if (ex * ex + ey * ey <= 1) { inMud = true; break; }
        }
      }

      const maxSpeed = (inMud ? 155 : 275) + (p.boostTimer > 0 ? 155 : 0) + (p.dashTimer > 0 ? 120 : 0);
      const accel = inMud ? 720 : 1250;

      // Slight forward assist if pressing nothing? No, require actual player movement for fair racing.
      const targetVx = dx * maxSpeed + (p.boostTimer > 0 ? 130 : 0);
      const targetVy = dy * (maxSpeed * 0.85);
      p.vx += clamp(targetVx - p.vx, -accel * dt, accel * dt);
      p.vy += clamp(targetVy - p.vy, -accel * dt, accel * dt);

      if (Math.hypot(p.vx, p.vy) > 15) {
        p.angle = Math.atan2(p.vy, p.vx);
      }

      // Jump action
      if (inp.jump && p.z === 0) {
        p.vz = 420;
        fx.push({ type: 'jump', x: r1(p.x), y: r1(p.y) });
      }

      // Dash or use item
      if (inp.dash || inp.item) {
        if (p.item) {
          const used = p.item;
          p.item = null;
          if (used === 'banana') {
            state.bananas.push({
              id: state.nextObjId++,
              x: p.x - 32,
              y: p.y,
              ownerId: p.id,
              grace: 0.4,
              ttl: 18,
              used: false,
            });
            fx.push({ type: 'item_banana', x: r1(p.x - 24), y: r1(p.y), name: p.name });
          } else if (used === 'rocket') {
            p.boostTimer = 1.45;
            p.invulnTimer = 1.45;
            p.vx = Math.max(p.vx, 420);
            fx.push({ type: 'rocket', x: r1(p.x), y: r1(p.y), name: p.name });
          } else if (used === 'shockwave') {
            fx.push({ type: 'shockwave', x: r1(p.x), y: r1(p.y), name: p.name });
            for (const other of players) {
              if (other.id === p.id || other.finished) continue;
              const d = dist(p.x, p.y, other.x, other.y);
              if (d < 155) {
                const dir = normalize(other.x - p.x, other.y - p.y);
                other.vx += (dir.len > 0 ? dir.x : -1) * 340;
                other.vy += dir.y * 340;
                other.stunTimer = Math.max(other.stunTimer, 0.55);
              }
            }
          }
        } else if (p.dashCd <= 0) {
          p.dashCd = 2.0;
          p.dashTimer = 0.24;
          const dir = Math.hypot(dx, dy) > 0.15 ? normalize(dx, dy) : { x: 1, y: 0 };
          p.vx += dir.x * 210;
          p.vy += dir.y * 170;
          fx.push({ type: 'dash', x: r1(p.x), y: r1(p.y) });
        }
      }
    }

    p.x = clamp(p.x + p.vx * dt, 45, state.worldWidth - 36);
    p.y = clamp(p.y + p.vy * dt, state.laneTop + p.radius, state.laneBottom - p.radius);

    // Boost pads
    if (p.z < 10) {
      for (const pad of pads) {
        if (p.x > pad.x && p.x < pad.x + pad.w && p.y > pad.y && p.y < pad.y + pad.h) {
          if (p.boostTimer < 0.65) {
            p.boostTimer = 0.85;
            p.vx = Math.max(p.vx, 400);
            fx.push({ type: 'boost', x: r1(p.x), y: r1(p.y) });
          }
        }
      }
    }

    // Mystery boxes
    for (const box of boxes) {
      if (!box.active) continue;
      if (dist(p.x, p.y, box.x, box.y) < p.radius + 20) {
        box.active = false;
        box.respawn = 5.5;
        if (!p.item) {
          const roll = rng();
          // Behind players slightly more likely to get rocket
          const leaderX = Math.max(...players.map(o => o.x));
          const behind = leaderX - p.x > 260;
          p.item = behind
            ? (roll < 0.55 ? 'rocket' : roll < 0.8 ? 'shockwave' : 'banana')
            : (roll < 0.5 ? 'banana' : roll < 0.8 ? 'shockwave' : 'rocket');
          fx.push({ type: 'pickup', x: r1(box.x), y: r1(box.y), item: p.item });
        }
      }
    }

    // Hurdles
    for (const h of hurdles) {
      const inY = p.y + p.radius * 0.65 > h.y && p.y - p.radius * 0.65 < h.y + h.h;
      const inX = p.x + p.radius * 0.7 > h.x && p.x - p.radius * 0.7 < h.x + h.w;
      if (inX && inY) {
        if (p.z >= 18) {
          if (!h.clearedBy.has(p.id)) {
            h.clearedBy.add(p.id);
            p.stats.hurdlesCleared += 1;
            p.vx = Math.min(p.vx + 55, 420);
            fx.push({ type: 'clear', x: r1(p.x), y: r1(p.y) });
          }
        } else if (p.invulnTimer > 0) {
          // Rocket smashes through!
          if (!h.clearedBy.has(p.id)) {
            h.clearedBy.add(p.id);
            fx.push({ type: 'hit', x: r1(h.x), y: r1(p.y), power: 1 });
          }
        } else if (p.stunTimer <= 0) {
          p.stunTimer = 0.65;
          p.vx = -120;
          p.x = Math.min(p.x, h.x - p.radius * 0.75);
          fx.push({ type: 'trip', x: r1(p.x), y: r1(p.y), name: p.name });
        }
      }
    }

    // Bananas
    for (const b of state.bananas) {
      if (b.grace > 0) b.grace -= dt;
      if (b.used) continue;
      if (b.ownerId === p.id && b.grace > 0) continue;
      if (p.z < 12 && dist(p.x, p.y, b.x, b.y) < p.radius + 14) {
        b.used = true;
        if (p.invulnTimer <= 0) {
          p.stunTimer = 0.9;
          p.vx = -90;
          p.vy = (rng() - 0.5) * 260;
          p.stats.slips += 1;
          fx.push({ type: 'banana_slip', x: r1(b.x), y: r1(b.y), name: p.name });
        }
      }
    }

    // Finish line check
    if (p.x >= state.finishX) {
      p.finished = true;
      p.finishTime = state.elapsed;
      state.finishedCount += 1;
      if (state.firstFinishTime === null) state.firstFinishTime = state.elapsed;
      fx.push({ type: 'finish', x: r1(p.x), y: r1(p.y), rank: state.finishedCount, name: p.name });
    }
  }

  // Player-to-player bumps
  for (let i = 0; i < players.length; i++) {
    for (let j = i + 1; j < players.length; j++) {
      const a = players[i];
      const b = players[j];
      if (a.finished || b.finished) continue;
      if (Math.abs(a.z - b.z) > 22) continue;
      const res = resolveCircleBounce(a, b, 0.7, 35);
      if (res && res.impact > 180) {
        fx.push({ type: 'hit', x: r1((a.x + b.x) / 2), y: r1((a.y + b.y) / 2), power: 0.7 });
      }
    }
  }

  // Update progress score for HUD
  for (const p of players) {
    p.score = Math.round(clamp((p.x - 110) / (state.finishX - 110), 0, 1) * 100);
  }

  const allFinished = state.finishedCount >= players.length;
  const graceOver = state.firstFinishTime !== null && state.elapsed - state.firstFinishTime >= 7.5;
  if (allFinished || graceOver || state.timeLeft <= 0) {
    state.over = true;
  }
}

// =========================================================
// Event 2: 摇晃浮台相扑 (wobbly_sumo)
// =========================================================
function createWobblySumo(members, rng) {
  const meta = EVENT_MAP.wobbly_sumo;
  const cx = meta.worldWidth / 2;
  const cy = meta.worldHeight / 2;
  const startR = 148;
  const players = members.map((m, i) => {
    const a = (i / members.length) * Math.PI * 2;
    return basePlayer(m, cx + Math.cos(a) * startR, cy + Math.sin(a) * startR, a + Math.PI);
  });

  const bumpers = [0, 1, 2].map(i => {
    const a = (i / 3) * Math.PI * 2 - Math.PI / 2;
    return { x: cx + Math.cos(a) * 86, y: cy + Math.sin(a) * 86, r: 17, pulse: 0 };
  });

  return {
    eventId: 'wobbly_sumo',
    worldWidth: meta.worldWidth,
    worldHeight: meta.worldHeight,
    cx,
    cy,
    platformR: 255,
    minPlatformR: 98,
    elapsed: 0,
    timeLeft: meta.duration,
    elimCounter: 0,
    players,
    bumpers,
    chilies: [],
    bowlers: [],
    chiliTimer: 4.5,
    bowlerTimer: 6.5,
    nextObjId: 1,
    fx: [],
    over: false,
    rng,
  };
}

function stepWobblySumo(state, inputs, dt) {
  const { players, bumpers, fx, rng, cx, cy } = state;

  // Gradually shrink platform
  const shrinkProgress = clamp(state.elapsed / 38, 0, 1);
  state.platformR = 255 - (255 - state.minPlatformR) * shrinkProgress;

  for (const b of bumpers) {
    b.pulse = Math.max(0, b.pulse - dt * 4);
  }

  // Spawn giant chili powerup
  state.chiliTimer -= dt;
  if (state.chiliTimer <= 0 && state.chilies.length < 2) {
    state.chiliTimer = 6.5 + rng() * 2.5;
    const a = rng() * Math.PI * 2;
    const rr = rng() * Math.max(30, state.platformR - 55);
    state.chilies.push({ id: state.nextObjId++, x: cx + Math.cos(a) * rr, y: cy + Math.sin(a) * rr, ttl: 12 });
  }
  for (const c of state.chilies) c.ttl -= dt;
  state.chilies = state.chilies.filter(c => c.ttl > 0 && dist(c.x, c.y, cx, cy) < state.platformR - 12);

  // Spawn chaotic bowling ball
  state.bowlerTimer -= dt;
  if (state.bowlerTimer <= 0) {
    state.bowlerTimer = 6.8;
    const a = rng() * Math.PI * 2;
    const spawnDist = state.platformR + 95;
    const targetOffsetA = a + Math.PI + (rng() - 0.5) * 0.45;
    const speed = 290 + rng() * 70;
    state.bowlers.push({
      id: state.nextObjId++,
      x: cx + Math.cos(a) * spawnDist,
      y: cy + Math.sin(a) * spawnDist,
      vx: Math.cos(targetOffsetA) * speed,
      vy: Math.sin(targetOffsetA) * speed,
      r: 24,
      ttl: 4.5,
    });
    fx.push({ type: 'warning', x: r1(cx + Math.cos(a) * state.platformR), y: r1(cy + Math.sin(a) * state.platformR) });
  }
  for (const ball of state.bowlers) {
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;
    ball.ttl -= dt;
  }
  state.bowlers = state.bowlers.filter(b => b.ttl > 0);

  for (const p of players) {
    if (!p.alive) continue;
    const inp = inputs[p.id] || {};
    p.dashCd = Math.max(0, p.dashCd - dt);
    p.dashTimer = Math.max(0, p.dashTimer - dt);
    p.stunTimer = Math.max(0, p.stunTimer - dt);
    p.giantTimer = Math.max(0, p.giantTimer - dt);
    p.radius = p.giantTimer > 0 ? 27 : 20;

    let dx = clamp(Number(inp.dx) || 0, -1, 1);
    let dy = clamp(Number(inp.dy) || 0, -1, 1);
    const n = normalize(dx, dy);
    if (n.len > 1) { dx = n.x; dy = n.y; }

    if (p.stunTimer <= 0) {
      const accel = p.dashTimer > 0 ? 450 : 1080;
      const maxSpd = p.giantTimer > 0 ? 220 : 245;
      p.vx += dx * accel * dt;
      p.vy += dy * accel * dt;
      // Gentle friction so knockback carries momentum!
      const drag = p.dashTimer > 0 ? 0.96 : Math.pow(0.06, dt);
      p.vx *= drag;
      p.vy *= drag;

      if (p.dashTimer <= 0) {
        const curSpd = Math.hypot(p.vx, p.vy);
        if (curSpd > maxSpd && (dx !== 0 || dy !== 0)) {
          // Only gently damp excess speed from knockback
          p.vx *= 0.95;
          p.vy *= 0.95;
        }
      }

      if (Math.hypot(dx, dy) > 0.15) p.angle = Math.atan2(dy, dx);

      if ((inp.jump || inp.dash) && p.dashCd <= 0) {
        p.dashCd = 1.65;
        p.dashTimer = 0.28;
        const dir = Math.hypot(dx, dy) > 0.15 ? normalize(dx, dy) : { x: Math.cos(p.angle), y: Math.sin(p.angle) };
        const impulse = p.giantTimer > 0 ? 430 : 480;
        p.vx = dir.x * impulse;
        p.vy = dir.y * impulse;
        fx.push({ type: 'dash', x: r1(p.x), y: r1(p.y) });
      }
    } else {
      p.vx *= Math.pow(0.18, dt);
      p.vy *= Math.pow(0.18, dt);
    }

    p.x += p.vx * dt;
    p.y += p.vy * dt;

    // Chili pickup
    for (let i = state.chilies.length - 1; i >= 0; i--) {
      const c = state.chilies[i];
      if (dist(p.x, p.y, c.x, c.y) < p.radius + 16) {
        state.chilies.splice(i, 1);
        p.giantTimer = 5.5;
        fx.push({ type: 'chili', x: r1(p.x), y: r1(p.y), name: p.name });
      }
    }

    // Bumpers
    for (const b of bumpers) {
      if (dist(b.x, b.y, cx, cy) > state.platformR - 14) continue;
      const d = dist(p.x, p.y, b.x, b.y);
      const minD = p.radius + b.r;
      if (d < minD && d > 0.001) {
        const nx = (p.x - b.x) / d;
        const ny = (p.y - b.y) / d;
        p.x = b.x + nx * minD;
        p.y = b.y + ny * minD;
        p.vx = nx * 360;
        p.vy = ny * 360;
        b.pulse = 1;
        fx.push({ type: 'boing', x: r1(b.x), y: r1(b.y) });
      }
    }

    // Bowling balls
    for (const ball of state.bowlers) {
      const d = dist(p.x, p.y, ball.x, ball.y);
      if (d < p.radius + ball.r && d > 0.001) {
        const nx = (p.x - ball.x) / d;
        const ny = (p.y - ball.y) / d;
        p.vx = nx * 460 + ball.vx * 0.4;
        p.vy = ny * 460 + ball.vy * 0.4;
        p.stunTimer = 0.25;
        fx.push({ type: 'hit', x: r1(p.x), y: r1(p.y), power: 1.2 });
      }
    }
  }

  // Player collisions with sumo knockback
  for (let i = 0; i < players.length; i++) {
    for (let j = i + 1; j < players.length; j++) {
      const a = players[i];
      const b = players[j];
      if (!a.alive || !b.alive) continue;
      const d = dist(a.x, a.y, b.x, b.y);
      if (d >= a.radius + b.radius) continue;

      const aPower = (a.dashTimer > 0 ? 1.85 : 1) * (a.giantTimer > 0 ? 1.5 : 1);
      const bPower = (b.dashTimer > 0 ? 1.85 : 1) * (b.giantTimer > 0 ? 1.5 : 1);
      const res = resolveCircleBounce(a, b, 1.15, 75);
      if (res) {
        if (a.dashTimer > 0) {
          b.vx += res.nx * 240 * aPower;
          b.vy += res.ny * 240 * aPower;
          b.lastHitBy = a.id;
          b.lastHitTime = state.elapsed;
        }
        if (b.dashTimer > 0) {
          a.vx -= res.nx * 240 * bPower;
          a.vy -= res.ny * 240 * bPower;
          a.lastHitBy = b.id;
          a.lastHitTime = state.elapsed;
        }
        if (!b.lastHitBy || state.elapsed - b.lastHitTime > 2) { b.lastHitBy = a.id; b.lastHitTime = state.elapsed; }
        if (!a.lastHitBy || state.elapsed - a.lastHitTime > 2) { a.lastHitBy = b.id; a.lastHitTime = state.elapsed; }
        fx.push({
          type: 'hit',
          x: r1((a.x + b.x) / 2),
          y: r1((a.y + b.y) / 2),
          power: clamp(Math.max(aPower, bPower) * 0.85, 0.6, 1.6),
        });
      }
    }
  }

  // Check ring-out
  let aliveCount = 0;
  for (const p of players) {
    if (!p.alive) continue;
    if (dist(p.x, p.y, cx, cy) > state.platformR + p.radius * 0.4) {
      p.alive = false;
      state.elimCounter += 1;
      p.elimOrder = state.elimCounter;
      if (p.lastHitBy && state.elapsed - p.lastHitTime <= 3.5) {
        const killer = players.find(o => o.id === p.lastHitBy);
        if (killer) {
          killer.stats.knockouts += 1;
          killer.score += 1;
        }
      }
      fx.push({ type: 'splash', x: r1(p.x), y: r1(p.y), name: p.name });
    } else {
      aliveCount += 1;
    }
  }

  if (aliveCount <= 1 || state.timeLeft <= 0) {
    state.over = true;
  }
}

// =========================================================
// Event 3: 烫手炸弹乱斗 (bomb_tag)
// =========================================================
function assignBombs(state) {
  const alive = state.players.filter(p => p.alive);
  for (const p of state.players) {
    p.hasBomb = false;
    p.bombGrace = 0;
  }
  if (alive.length <= 1) return;
  const bombCount = alive.length >= 6 ? 2 : 1;
  const pool = [...alive];
  for (let k = 0; k < bombCount && pool.length > 0; k++) {
    const idx = Math.floor(state.rng() * pool.length);
    const chosen = pool.splice(idx, 1)[0];
    chosen.hasBomb = true;
    chosen.bombGrace = 0.5;
  }
  state.bombTimer = alive.length <= 3 ? 7.5 : 9.0;
}

function createBombTag(members, rng) {
  const meta = EVENT_MAP.bomb_tag;
  const cx = meta.worldWidth / 2;
  const cy = meta.worldHeight / 2;
  const players = members.map((m, i) => {
    const a = (i / members.length) * Math.PI * 2;
    return basePlayer(m, cx + Math.cos(a) * 190, cy + Math.sin(a) * 155, a + Math.PI);
  });

  const pads = [
    { x: 110, y: 105, r: 30, pulse: 0 },
    { x: meta.worldWidth - 110, y: 105, r: 30, pulse: 0 },
    { x: 110, y: meta.worldHeight - 105, r: 30, pulse: 0 },
    { x: meta.worldWidth - 110, y: meta.worldHeight - 105, r: 30, pulse: 0 },
  ];
  const pillars = [
    { x: cx - 175, y: cy, r: 34 },
    { x: cx + 175, y: cy, r: 34 },
  ];

  const state = {
    eventId: 'bomb_tag',
    worldWidth: meta.worldWidth,
    worldHeight: meta.worldHeight,
    elapsed: 0,
    timeLeft: meta.duration,
    bombTimer: 9.0,
    roundPause: 0,
    elimCounter: 0,
    players,
    pads,
    pillars,
    fx: [],
    over: false,
    rng,
  };
  assignBombs(state);
  return state;
}

function stepBombTag(state, inputs, dt) {
  const { players, pads, pillars, fx, worldWidth, worldHeight } = state;
  const margin = 42;

  for (const pad of pads) pad.pulse = Math.max(0, pad.pulse - dt * 3.5);

  if (state.roundPause > 0) {
    state.roundPause -= dt;
    if (state.roundPause <= 0) {
      const alive = players.filter(p => p.alive);
      if (alive.length <= 1) {
        state.over = true;
        return;
      }
      assignBombs(state);
    }
  } else {
    state.bombTimer -= dt;
  }

  for (const p of players) {
    if (!p.alive) continue;
    const inp = inputs[p.id] || {};
    p.dashCd = Math.max(0, p.dashCd - dt);
    p.dashTimer = Math.max(0, p.dashTimer - dt);
    p.bombGrace = Math.max(0, p.bombGrace - dt);
    p.stunTimer = Math.max(0, p.stunTimer - dt);

    let dx = clamp(Number(inp.dx) || 0, -1, 1);
    let dy = clamp(Number(inp.dy) || 0, -1, 1);
    const n = normalize(dx, dy);
    if (n.len > 1) { dx = n.x; dy = n.y; }

    const baseSpeed = p.hasBomb ? 286 : 252;
    const speed = baseSpeed + (p.dashTimer > 0 ? 175 : 0);

    if (p.stunTimer <= 0) {
      const targetVx = dx * speed;
      const targetVy = dy * speed;
      const accel = p.dashTimer > 0 ? 1800 : 1400;
      p.vx += clamp(targetVx - p.vx, -accel * dt, accel * dt);
      p.vy += clamp(targetVy - p.vy, -accel * dt, accel * dt);
      if (Math.hypot(dx, dy) > 0.15) p.angle = Math.atan2(dy, dx);

      if ((inp.jump || inp.dash) && p.dashCd <= 0) {
        p.dashCd = 2.1;
        p.dashTimer = 0.24;
        const dir = Math.hypot(dx, dy) > 0.15 ? normalize(dx, dy) : { x: Math.cos(p.angle), y: Math.sin(p.angle) };
        p.vx = dir.x * 460;
        p.vy = dir.y * 460;
        fx.push({ type: 'dash', x: r1(p.x), y: r1(p.y) });
      }
    } else {
      p.vx *= Math.pow(0.12, dt);
      p.vy *= Math.pow(0.12, dt);
    }

    p.x += p.vx * dt;
    p.y += p.vy * dt;

    // Arena walls with bounce
    if (p.x < margin + p.radius) { p.x = margin + p.radius; p.vx = Math.abs(p.vx) * 0.6; }
    if (p.x > worldWidth - margin - p.radius) { p.x = worldWidth - margin - p.radius; p.vx = -Math.abs(p.vx) * 0.6; }
    if (p.y < margin + p.radius) { p.y = margin + p.radius; p.vy = Math.abs(p.vy) * 0.6; }
    if (p.y > worldHeight - margin - p.radius) { p.y = worldHeight - margin - p.radius; p.vy = -Math.abs(p.vy) * 0.6; }

    // Pillars
    for (const pil of pillars) {
      const d = dist(p.x, p.y, pil.x, pil.y);
      const minD = p.radius + pil.r;
      if (d < minD && d > 0.001) {
        const nx = (p.x - pil.x) / d;
        const ny = (p.y - pil.y) / d;
        p.x = pil.x + nx * minD;
        p.y = pil.y + ny * minD;
      }
    }

    // Bounce trampolines
    for (const pad of pads) {
      if (dist(p.x, p.y, pad.x, pad.y) < pad.r + 8 && pad.pulse < 0.4) {
        const dir = normalize(worldWidth / 2 - pad.x, worldHeight / 2 - pad.y);
        p.vx = dir.x * 540;
        p.vy = dir.y * 540;
        pad.pulse = 1;
        fx.push({ type: 'boing', x: r1(pad.x), y: r1(pad.y) });
      }
    }
  }

  // Player collisions & bomb passing
  for (let i = 0; i < players.length; i++) {
    for (let j = i + 1; j < players.length; j++) {
      const a = players[i];
      const b = players[j];
      if (!a.alive || !b.alive) continue;
      const d = dist(a.x, a.y, b.x, b.y);
      if (d >= a.radius + b.radius + 5) continue;

      if (d < a.radius + b.radius) {
        resolveCircleBounce(a, b, 0.75, 40);
      }

      if (state.roundPause <= 0 && a.hasBomb !== b.hasBomb) {
        const holder = a.hasBomb ? a : b;
        const target = a.hasBomb ? b : a;
        if (holder.bombGrace <= 0 && target.bombGrace <= 0) {
          holder.hasBomb = false;
          holder.bombGrace = 0.7;
          holder.stats.bombPasses += 1;
          holder.score += 1;
          target.hasBomb = true;
          target.bombGrace = 0.55;
          fx.push({ type: 'bomb_pass', x: r1(target.x), y: r1(target.y), from: holder.name, to: target.name });
        }
      }
    }
  }

  // Detonate when timer reaches 0
  if (state.roundPause <= 0 && state.bombTimer <= 0) {
    const holders = players.filter(p => p.alive && p.hasBomb);
    for (const h of holders) {
      h.alive = false;
      h.hasBomb = false;
      state.elimCounter += 1;
      h.elimOrder = state.elimCounter;
      fx.push({ type: 'boom', x: r1(h.x), y: r1(h.y), name: h.name });
      // Knock nearby bystanders
      for (const o of players) {
        if (!o.alive) continue;
        const d = dist(h.x, h.y, o.x, o.y);
        if (d < 170 && d > 0.01) {
          const dir = normalize(o.x - h.x, o.y - h.y);
          o.vx += dir.x * 380;
          o.vy += dir.y * 380;
          o.stunTimer = 0.35;
        }
      }
    }
    const aliveCount = players.filter(p => p.alive).length;
    if (aliveCount <= 1) {
      state.over = true;
    } else {
      state.roundPause = 1.4;
    }
  }

  if (state.timeLeft <= 0) state.over = true;
}

// =========================================================
// Event 4: 疯狂多球抢夺 (chaos_soccer)
// =========================================================
function spawnSoccerBall(state, kind = null) {
  const { cx, cy, rng } = state;
  const roll = rng();
  const ballKind = kind || (roll < 0.2 ? 'gold' : roll < 0.36 ? 'bomb' : 'normal');
  const a = rng() * Math.PI * 2;
  const spd = 95 + rng() * 125;
  state.balls.push({
    id: state.nextObjId++,
    kind: ballKind,
    x: cx + (rng() - 0.5) * 30,
    y: cy + (rng() - 0.5) * 30,
    vx: Math.cos(a) * spd,
    vy: Math.sin(a) * spd,
    r: ballKind === 'gold' ? 15 : 17,
    lastTouch: null,
  });
}

function createChaosSoccer(members, rng) {
  const meta = EVENT_MAP.chaos_soccer;
  const cx = meta.worldWidth / 2;
  const cy = meta.worldHeight / 2;
  const goalRingRx = 375;
  const goalRingRy = 225;

  const goals = [];
  const players = members.map((m, i) => {
    const a = (i / members.length) * Math.PI * 2 - Math.PI / 2;
    const gx = cx + Math.cos(a) * goalRingRx;
    const gy = cy + Math.sin(a) * goalRingRy;
    goals.push({
      ownerId: m.id,
      name: m.name,
      color: m.color,
      x: gx,
      y: gy,
      r: 44,
    });
    const px = cx + Math.cos(a) * (goalRingRx - 105);
    const py = cy + Math.sin(a) * (goalRingRy - 70);
    return basePlayer(m, px, py, a + Math.PI);
  });

  const state = {
    eventId: 'chaos_soccer',
    worldWidth: meta.worldWidth,
    worldHeight: meta.worldHeight,
    cx,
    cy,
    elapsed: 0,
    timeLeft: meta.duration,
    players,
    goals,
    balls: [],
    spawnTimer: 1.5,
    nextObjId: 1,
    fx: [],
    over: false,
    rng,
  };

  const initialCount = Math.min(7, Math.max(4, members.length + 1));
  for (let i = 0; i < initialCount; i++) {
    spawnSoccerBall(state, i === 0 ? 'gold' : 'normal');
  }
  return state;
}

function stepChaosSoccer(state, inputs, dt) {
  const { players, goals, balls, fx, worldWidth, worldHeight } = state;
  const margin = 36;
  const targetBallCount = Math.min(9, Math.max(4, players.length + 2));

  state.spawnTimer -= dt;
  if (state.spawnTimer <= 0 && balls.length < targetBallCount) {
    state.spawnTimer = 1.65;
    spawnSoccerBall(state);
  }

  for (const p of players) {
    const inp = inputs[p.id] || {};
    p.dashCd = Math.max(0, p.dashCd - dt);
    p.dashTimer = Math.max(0, p.dashTimer - dt);
    p.stunTimer = Math.max(0, p.stunTimer - dt);

    let dx = clamp(Number(inp.dx) || 0, -1, 1);
    let dy = clamp(Number(inp.dy) || 0, -1, 1);
    const n = normalize(dx, dy);
    if (n.len > 1) { dx = n.x; dy = n.y; }

    if (p.stunTimer <= 0) {
      const speed = 268 + (p.dashTimer > 0 ? 175 : 0);
      p.vx += clamp(dx * speed - p.vx, -1550 * dt, 1550 * dt);
      p.vy += clamp(dy * speed - p.vy, -1550 * dt, 1550 * dt);
      if (Math.hypot(dx, dy) > 0.15) p.angle = Math.atan2(dy, dx);

      if ((inp.jump || inp.dash) && p.dashCd <= 0) {
        p.dashCd = 1.35;
        p.dashTimer = 0.22;
        const dir = Math.hypot(dx, dy) > 0.15 ? normalize(dx, dy) : { x: Math.cos(p.angle), y: Math.sin(p.angle) };
        p.vx = dir.x * 465;
        p.vy = dir.y * 465;
        fx.push({ type: 'dash', x: r1(p.x), y: r1(p.y) });

        // Power kick nearby balls!
        for (const ball of balls) {
          const d = dist(p.x, p.y, ball.x, ball.y);
          if (d < p.radius + ball.r + 28) {
            const bdir = normalize(ball.x - p.x, ball.y - p.y);
            const kickDir = bdir.len > 0.01 ? bdir : dir;
            ball.vx = kickDir.x * 560;
            ball.vy = kickDir.y * 560;
            ball.lastTouch = p.id;
            fx.push({ type: 'kick', x: r1(ball.x), y: r1(ball.y) });
          }
        }
      }
    } else {
      p.vx *= Math.pow(0.15, dt);
      p.vy *= Math.pow(0.15, dt);
    }

    p.x = clamp(p.x + p.vx * dt, margin + p.radius, worldWidth - margin - p.radius);
    p.y = clamp(p.y + p.vy * dt, margin + p.radius, worldHeight - margin - p.radius);
  }

  // Player-player tackle
  for (let i = 0; i < players.length; i++) {
    for (let j = i + 1; j < players.length; j++) {
      const a = players[i];
      const b = players[j];
      const res = resolveCircleBounce(a, b, 0.85, 50);
      if (res) {
        if (a.dashTimer > 0 && b.dashTimer <= 0) b.stunTimer = Math.max(b.stunTimer, 0.35);
        if (b.dashTimer > 0 && a.dashTimer <= 0) a.stunTimer = Math.max(a.stunTimer, 0.35);
        if (res.impact > 180) fx.push({ type: 'hit', x: r1((a.x + b.x) / 2), y: r1((a.y + b.y) / 2), power: 0.8 });
      }
    }
  }

  // Balls physics
  for (let i = balls.length - 1; i >= 0; i--) {
    const ball = balls[i];
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;
    ball.vx *= Math.pow(0.28, dt);
    ball.vy *= Math.pow(0.28, dt);

    if (ball.x < margin + ball.r) { ball.x = margin + ball.r; ball.vx = Math.abs(ball.vx) * 0.85; }
    if (ball.x > worldWidth - margin - ball.r) { ball.x = worldWidth - margin - ball.r; ball.vx = -Math.abs(ball.vx) * 0.85; }
    if (ball.y < margin + ball.r) { ball.y = margin + ball.r; ball.vy = Math.abs(ball.vy) * 0.85; }
    if (ball.y > worldHeight - margin - ball.r) { ball.y = worldHeight - margin - ball.r; ball.vy = -Math.abs(ball.vy) * 0.85; }

    // Player-ball dribble/kick
    for (const p of players) {
      const d = dist(p.x, p.y, ball.x, ball.y);
      const minD = p.radius + ball.r;
      if (d < minD && d > 0.001) {
        const nx = (ball.x - p.x) / d;
        const ny = (ball.y - p.y) / d;
        ball.x = p.x + nx * minD;
        ball.y = p.y + ny * minD;
        const kickSpd = p.dashTimer > 0 ? 490 : 250;
        ball.vx = nx * kickSpd + p.vx * 0.65;
        ball.vy = ny * kickSpd + p.vy * 0.65;
        ball.lastTouch = p.id;
      }
    }

    // Ball-ball bounce
    for (let j = i - 1; j >= 0; j--) {
      const other = balls[j];
      const d = dist(ball.x, ball.y, other.x, other.y);
      const minD = ball.r + other.r;
      if (d < minD && d > 0.001) {
        const nx = (ball.x - other.x) / d;
        const ny = (ball.y - other.y) / d;
        const ov = (minD - d) * 0.5;
        ball.x += nx * ov; ball.y += ny * ov;
        other.x -= nx * ov; other.y -= ny * ov;
        const tx = ball.vx; const ty = ball.vy;
        ball.vx = other.vx * 0.9; ball.vy = other.vy * 0.9;
        other.vx = tx * 0.9; other.vy = ty * 0.9;
      }
    }

    // Goal scoring check
    let scored = false;
    for (const g of goals) {
      if (dist(ball.x, ball.y, g.x, g.y) < g.r - 4) {
        const owner = players.find(p => p.id === g.ownerId);
        if (owner) {
          const pts = ball.kind === 'gold' ? 3 : ball.kind === 'bomb' ? -2 : 1;
          owner.score = Math.max(0, owner.score + pts);
          if (pts > 0) owner.stats.goals += 1;
          fx.push({
            type: ball.kind === 'bomb' ? 'boom' : 'goal',
            x: r1(g.x),
            y: r1(g.y),
            points: pts,
            name: owner.name,
          });
          if (ball.kind === 'bomb') {
            for (const o of players) {
              const od = dist(g.x, g.y, o.x, o.y);
              if (od < 150 && od > 0.01) {
                const dir = normalize(o.x - g.x, o.y - g.y);
                o.vx += dir.x * 360;
                o.vy += dir.y * 360;
                o.stunTimer = 0.45;
              }
            }
          }
        }
        balls.splice(i, 1);
        scored = true;
        break;
      }
    }
    if (scored) continue;
  }

  if (state.timeLeft <= 0) state.over = true;
}

// =========================================================
// Event 5: 滚木大扫荡 (sweeper_wipeout)
// =========================================================
function createSweeperWipeout(members, rng) {
  const meta = EVENT_MAP.sweeper_wipeout;
  const cx = meta.worldWidth / 2;
  const cy = meta.worldHeight / 2;
  const players = members.map((m, i) => {
    const a = (i / members.length) * Math.PI * 2;
    return basePlayer(m, cx + Math.cos(a) * 145, cy + Math.sin(a) * 145, a + Math.PI / 2);
  });

  return {
    eventId: 'sweeper_wipeout',
    worldWidth: meta.worldWidth,
    worldHeight: meta.worldHeight,
    cx,
    cy,
    platformR: 242,
    hubR: 34,
    elapsed: 0,
    timeLeft: meta.duration,
    elimCounter: 0,
    lowAngle: 0,
    lowSpeed: 1.45,
    lowDir: 1,
    highAngle: Math.PI,
    highSpeed: -0.95,
    highActive: false,
    reverseTimer: 10.5,
    reverseWarn: 0,
    players,
    coins: [],
    coinTimer: 2.0,
    nextObjId: 1,
    fx: [],
    over: false,
    rng,
  };
}

function pointToSegmentDist(px, py, ax, ay, bx, by) {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq < 1e-6) return { d: dist(px, py, ax, ay), t: 0, cx: ax, cy: ay };
  const t = clamp(((px - ax) * abx + (py - ay) * aby) / lenSq, 0, 1);
  const cx = ax + abx * t;
  const cy = ay + aby * t;
  return { d: dist(px, py, cx, cy), t, cx, cy };
}

function stepSweeperWipeout(state, inputs, dt) {
  const { players, fx, rng, cx, cy, platformR, hubR } = state;

  // Ramp up sweeper speed and occasional direction flips
  const speedScale = 1 + clamp(state.elapsed / 32, 0, 1.35);
  state.reverseTimer -= dt;
  if (state.reverseTimer <= 1.2 && state.reverseTimer > 0) {
    state.reverseWarn = 1.2 - state.reverseTimer;
  } else {
    state.reverseWarn = 0;
  }
  if (state.reverseTimer <= 0) {
    state.reverseTimer = 9.5 + rng() * 3;
    state.lowDir *= -1;
    fx.push({ type: 'sweep_reverse', x: cx, y: cy });
  }

  const lowOmega = state.lowDir * state.lowSpeed * speedScale;
  state.lowAngle += lowOmega * dt;

  if (state.elapsed >= 12) {
    state.highActive = true;
    state.highAngle += state.highSpeed * (0.9 + speedScale * 0.45) * dt;
  }

  // Spawn bonus coins
  state.coinTimer -= dt;
  if (state.coinTimer <= 0 && state.coins.length < 5) {
    state.coinTimer = 2.6;
    const a = rng() * Math.PI * 2;
    const rr = hubR + 36 + rng() * (platformR - hubR - 72);
    state.coins.push({ id: state.nextObjId++, x: cx + Math.cos(a) * rr, y: cy + Math.sin(a) * rr, ttl: 11 });
  }
  for (const c of state.coins) c.ttl -= dt;
  state.coins = state.coins.filter(c => c.ttl > 0);

  for (const p of players) {
    if (!p.alive) continue;
    const inp = inputs[p.id] || {};
    p.dashCd = Math.max(0, p.dashCd - dt);
    p.dashTimer = Math.max(0, p.dashTimer - dt);
    p.stunTimer = Math.max(0, p.stunTimer - dt);

    // Jump physics
    if (p.z > 0 || p.vz > 0) {
      p.vz -= 1280 * dt;
      p.z += p.vz * dt;
      if (p.z <= 0) {
        p.z = 0;
        p.vz = 0;
      }
    }

    let dx = clamp(Number(inp.dx) || 0, -1, 1);
    let dy = clamp(Number(inp.dy) || 0, -1, 1);
    const n = normalize(dx, dy);
    if (n.len > 1) { dx = n.x; dy = n.y; }

    if (p.stunTimer <= 0) {
      const accel = p.z > 0 ? 680 : 1280;
      const maxSpd = 240 + (p.dashTimer > 0 ? 150 : 0);
      p.vx += clamp(dx * maxSpd - p.vx, -accel * dt, accel * dt);
      p.vy += clamp(dy * maxSpd - p.vy, -accel * dt, accel * dt);
      if (Math.hypot(dx, dy) > 0.15) p.angle = Math.atan2(dy, dx);

      if (inp.jump && p.z === 0) {
        p.vz = 445;
        fx.push({ type: 'jump', x: r1(p.x), y: r1(p.y) });
      }
      if (inp.dash && p.dashCd <= 0) {
        p.dashCd = 2.0;
        p.dashTimer = 0.22;
        const dir = Math.hypot(dx, dy) > 0.15 ? normalize(dx, dy) : { x: Math.cos(p.angle), y: Math.sin(p.angle) };
        p.vx += dir.x * 260;
        p.vy += dir.y * 260;
        fx.push({ type: 'dash', x: r1(p.x), y: r1(p.y) });
      }
    } else {
      p.vx *= Math.pow(0.25, dt);
      p.vy *= Math.pow(0.25, dt);
    }

    p.x += p.vx * dt;
    p.y += p.vy * dt;

    // Center hub collision
    const hubD = dist(p.x, p.y, cx, cy);
    if (hubD < hubR + p.radius && hubD > 0.001) {
      const nx = (p.x - cx) / hubD;
      const ny = (p.y - cy) / hubD;
      p.x = cx + nx * (hubR + p.radius);
      p.y = cy + ny * (hubR + p.radius);
    }

    // Coin pickup
    for (let i = state.coins.length - 1; i >= 0; i--) {
      const c = state.coins[i];
      if (dist(p.x, p.y, c.x, c.y) < p.radius + 14) {
        state.coins.splice(i, 1);
        p.stats.coins += 1;
        p.score += 10;
        fx.push({ type: 'coin', x: r1(c.x), y: r1(c.y) });
      }
    }

    // Low red sweeper bar (double-sided across center, jumpable when z >= 18)
    if (p.z < 18) {
      const ex = cx + Math.cos(state.lowAngle) * (platformR + 10);
      const ey = cy + Math.sin(state.lowAngle) * (platformR + 10);
      const sx = cx - Math.cos(state.lowAngle) * (platformR + 10);
      const sy = cy - Math.sin(state.lowAngle) * (platformR + 10);
      const seg = pointToSegmentDist(p.x, p.y, sx, sy, ex, ey);
      if (seg.d < p.radius + 9) {
        // Tangent knock direction
        const rx = p.x - cx;
        const ry = p.y - cy;
        const tanDir = normalize(-ry * Math.sign(lowOmega), rx * Math.sign(lowOmega));
        const outDir = normalize(rx, ry);
        p.vx = tanDir.x * 360 + outDir.x * 230;
        p.vy = tanDir.y * 360 + outDir.y * 230;
        p.stunTimer = 0.35;
        fx.push({ type: 'hit', x: r1(p.x), y: r1(p.y), power: 1.15 });
      }
    }

    // High purple sweeper bar (single arm, pushes even when jumping!)
    if (state.highActive) {
      const hx = cx + Math.cos(state.highAngle) * (platformR + 6);
      const hy = cy + Math.sin(state.highAngle) * (platformR + 6);
      const seg = pointToSegmentDist(p.x, p.y, cx, cy, hx, hy);
      if (seg.d < p.radius + 11) {
        const rx = p.x - cx;
        const ry = p.y - cy;
        const tanDir = normalize(ry, -rx); // highSpeed is negative
        const outDir = normalize(rx, ry);
        p.vx = tanDir.x * 260 + outDir.x * 210;
        p.vy = tanDir.y * 260 + outDir.y * 210;
        p.stunTimer = 0.25;
        fx.push({ type: 'hit', x: r1(p.x), y: r1(p.y), power: 0.95 });
      }
    }
  }

  // Player collisions
  for (let i = 0; i < players.length; i++) {
    for (let j = i + 1; j < players.length; j++) {
      const a = players[i];
      const b = players[j];
      if (!a.alive || !b.alive) continue;
      if (Math.abs(a.z - b.z) > 22) continue;
      const res = resolveCircleBounce(a, b, 0.95, 55);
      if (res) {
        if (a.dashTimer > 0) { b.vx += res.nx * 190; b.vy += res.ny * 190; }
        if (b.dashTimer > 0) { a.vx -= res.nx * 190; a.vy -= res.ny * 190; }
      }
    }
  }

  // Ring-out check
  let aliveCount = 0;
  for (const p of players) {
    if (!p.alive) continue;
    if (dist(p.x, p.y, cx, cy) > platformR + p.radius * 0.45 && p.z < 8) {
      p.alive = false;
      state.elimCounter += 1;
      p.elimOrder = state.elimCounter;
      fx.push({ type: 'splash', x: r1(p.x), y: r1(p.y), name: p.name });
    } else {
      aliveCount += 1;
      // Survival points accumulate smoothly
      p.score = Math.round(state.elapsed * 2 + p.stats.coins * 10);
    }
  }

  if (aliveCount <= 1 || state.timeLeft <= 0) {
    state.over = true;
  }
}

// =========================================================
// Public Unified Event Engine API
// =========================================================
export function createEventState(eventId, members, seed = Date.now()) {
  const rng = makeRng(seed);
  if (eventId === 'hurdle_dash') return createHurdleDash(members, rng);
  if (eventId === 'wobbly_sumo') return createWobblySumo(members, rng);
  if (eventId === 'bomb_tag') return createBombTag(members, rng);
  if (eventId === 'chaos_soccer') return createChaosSoccer(members, rng);
  if (eventId === 'sweeper_wipeout') return createSweeperWipeout(members, rng);
  throw new Error(`Unknown event: ${eventId}`);
}

export function stepEventState(state, inputs, dt) {
  if (state.over) return state;
  state.fx = [];
  state.elapsed += dt;
  state.timeLeft = Math.max(0, state.timeLeft - dt);

  if (state.eventId === 'hurdle_dash') stepHurdleDash(state, inputs, dt);
  else if (state.eventId === 'wobbly_sumo') stepWobblySumo(state, inputs, dt);
  else if (state.eventId === 'bomb_tag') stepBombTag(state, inputs, dt);
  else if (state.eventId === 'chaos_soccer') stepChaosSoccer(state, inputs, dt);
  else if (state.eventId === 'sweeper_wipeout') stepSweeperWipeout(state, inputs, dt);
  return state;
}

export function computeEventRankings(state) {
  const list = [...state.players];
  if (state.eventId === 'hurdle_dash') {
    list.sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      return b.x - a.x;
    });
  } else if (state.eventId === 'wobbly_sumo') {
    list.sort((a, b) => {
      if (a.alive !== b.alive) return a.alive ? -1 : 1;
      if (!a.alive && !b.alive && b.elimOrder !== a.elimOrder) return b.elimOrder - a.elimOrder;
      return b.stats.knockouts - a.stats.knockouts;
    });
  } else if (state.eventId === 'bomb_tag') {
    list.sort((a, b) => {
      if (a.alive !== b.alive) return a.alive ? -1 : 1;
      if (!a.alive && !b.alive && b.elimOrder !== a.elimOrder) return b.elimOrder - a.elimOrder;
      return b.stats.bombPasses - a.stats.bombPasses;
    });
  } else if (state.eventId === 'chaos_soccer') {
    list.sort((a, b) => b.score - a.score || b.stats.goals - a.stats.goals);
  } else if (state.eventId === 'sweeper_wipeout') {
    list.sort((a, b) => {
      if (a.alive !== b.alive) return a.alive ? -1 : 1;
      if (b.score !== a.score) return b.score - a.score;
      return b.elimOrder - a.elimOrder;
    });
  }

  return list.map((p, idx) => {
    const basePts = PLACEMENT_POINTS[idx] ?? 10;
    let bonus = 0;
    let detail = '';
    if (state.eventId === 'hurdle_dash') {
      detail = p.finished ? `${p.finishTime.toFixed(2)}s 冲线` : `跑完 ${p.score}%`;
    } else if (state.eventId === 'wobbly_sumo') {
      bonus = p.stats.knockouts * 8;
      detail = p.alive ? `擂台霸主 · 击落 ${p.stats.knockouts} 人` : `第 ${p.elimOrder} 位落水 · 击落 ${p.stats.knockouts}`;
    } else if (state.eventId === 'bomb_tag') {
      bonus = p.stats.bombPasses * 5;
      detail = p.alive ? `幸存赢家 · 甩锅 ${p.stats.bombPasses} 次` : `轰飞出局 · 甩锅 ${p.stats.bombPasses} 次`;
    } else if (state.eventId === 'chaos_soccer') {
      detail = `得分 ${p.score}（进球 ${p.stats.goals}）`;
    } else if (state.eventId === 'sweeper_wipeout') {
      bonus = p.stats.coins * 4;
      detail = p.alive ? `坚守全程 · 金币 ${p.stats.coins}` : `积分 ${p.score} · 金币 ${p.stats.coins}`;
    }
    return {
      id: p.id,
      name: p.name,
      avatar: p.avatar,
      color: p.color,
      isBot: p.isBot,
      rank: idx + 1,
      points: basePts + bonus,
      bonus,
      detail,
      stats: { ...p.stats },
    };
  });
}

export function serializeEventState(state) {
  const players = state.players.map(p => ({
    id: p.id,
    name: p.name,
    avatar: p.avatar,
    color: p.color,
    isBot: p.isBot,
    x: r1(p.x),
    y: r1(p.y),
    vx: r1(p.vx),
    vy: r1(p.vy),
    z: r1(p.z),
    a: r2(p.angle),
    r: p.radius,
    al: p.alive ? 1 : 0,
    fin: p.finished ? 1 : 0,
    sc: p.score,
    st: p.stunTimer > 0 ? 1 : 0,
    bo: p.boostTimer > 0 ? 1 : 0,
    da: p.dashTimer > 0 ? 1 : 0,
    gi: p.giantTimer > 0 ? 1 : 0,
    bm: p.hasBomb ? 1 : 0,
    it: p.item || '',
    sp: r2(p.spin),
    cd: r2(p.dashCd),
  }));

  const common = {
    eventId: state.eventId,
    w: state.worldWidth,
    h: state.worldHeight,
    elapsed: r2(state.elapsed),
    timeLeft: r2(state.timeLeft),
    players,
  };

  if (state.eventId === 'hurdle_dash') {
    return {
      ...common,
      finishX: state.finishX,
      laneTop: state.laneTop,
      laneBottom: state.laneBottom,
      hurdles: state.hurdles.map(h => [r1(h.x), r1(h.y), h.w, r1(h.h)]),
      pads: state.pads.map(p => [r1(p.x), r1(p.y), p.w, p.h]),
      muds: state.muds.map(m => [r1(m.x), r1(m.y), m.rx, m.ry]),
      boxes: state.boxes.filter(b => b.active).map(b => [r1(b.x), r1(b.y)]),
      bananas: state.bananas.map(b => [r1(b.x), r1(b.y)]),
    };
  }
  if (state.eventId === 'wobbly_sumo') {
    return {
      ...common,
      cx: state.cx,
      cy: state.cy,
      platformR: r1(state.platformR),
      bumpers: state.bumpers.map(b => [r1(b.x), r1(b.y), b.r, r2(b.pulse)]),
      chilies: state.chilies.map(c => [r1(c.x), r1(c.y)]),
      bowlers: state.bowlers.map(b => [r1(b.x), r1(b.y), b.r]),
    };
  }
  if (state.eventId === 'bomb_tag') {
    return {
      ...common,
      bombTimer: r2(Math.max(0, state.bombTimer)),
      roundPause: r2(Math.max(0, state.roundPause)),
      pads: state.pads.map(p => [r1(p.x), r1(p.y), p.r, r2(p.pulse)]),
      pillars: state.pillars.map(p => [r1(p.x), r1(p.y), p.r]),
    };
  }
  if (state.eventId === 'chaos_soccer') {
    return {
      ...common,
      goals: state.goals.map(g => ({
        id: g.ownerId,
        name: g.name,
        color: g.color,
        x: r1(g.x),
        y: r1(g.y),
        r: g.r,
      })),
      balls: state.balls.map(b => [b.id, b.kind, r1(b.x), r1(b.y), b.r]),
    };
  }
  if (state.eventId === 'sweeper_wipeout') {
    return {
      ...common,
      cx: state.cx,
      cy: state.cy,
      platformR: state.platformR,
      hubR: state.hubR,
      lowAngle: r2(state.lowAngle),
      highAngle: r2(state.highAngle),
      highActive: state.highActive ? 1 : 0,
      reverseWarn: r2(state.reverseWarn),
      coins: state.coins.map(c => [r1(c.x), r1(c.y)]),
    };
  }
  return common;
}
