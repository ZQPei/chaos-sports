import { clamp, dist, normalize } from './constants.mjs';

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

function aiHurdleDash(state, p, skill) {
  let dx = 1;
  let dy = 0;
  let jump = false;
  let dash = false;

  // Avoid mud & bananas ahead, steer toward boost pads or boxes
  let steerY = 0;
  for (const pad of state.pads) {
    const px = pad.x + pad.w * 0.5;
    const py = pad.y + pad.h * 0.5;
    if (px > p.x + 20 && px < p.x + 260) {
      steerY += clamp((py - p.y) / 90, -1, 1) * 1.1;
    }
  }
  for (const box of state.boxes) {
    if (!box.active || p.item) continue;
    if (box.x > p.x + 15 && box.x < p.x + 210 && Math.abs(box.y - p.y) < 110) {
      steerY += clamp((box.y - p.y) / 70, -1, 1) * 1.25;
    }
  }
  for (const b of state.bananas) {
    if (b.x > p.x && b.x < p.x + 120 && Math.abs(b.y - p.y) < 42) {
      steerY += (p.y > b.y ? 1 : -1) * 2.2;
    }
  }
  for (const m of state.muds) {
    if (m.x > p.x && m.x < p.x + 130 && Math.abs(m.y - p.y) < m.ry + 16) {
      steerY += (p.y > m.y ? 1 : -1) * 1.4;
    }
  }

  // Jump over approaching hurdles
  for (const h of state.hurdles) {
    if (p.y + 18 > h.y && p.y - 18 < h.y + h.h) {
      const gap = h.x - p.x;
      if (gap > 14 && gap < 68 + skill * 22 && p.z === 0) {
        jump = true;
      }
    }
  }

  // Use item smartly
  if (p.item === 'rocket') {
    dash = true;
  } else if (p.item === 'banana') {
    const someoneBehind = state.players.some(o => o.id !== p.id && o.x < p.x - 20 && p.x - o.x < 190 && Math.abs(o.y - p.y) < 55);
    if (someoneBehind || state.elapsed > 14) dash = true;
  } else if (p.item === 'shockwave') {
    const close = state.players.some(o => o.id !== p.id && dist(p.x, p.y, o.x, o.y) < 125);
    if (close) dash = true;
  } else if (p.dashCd <= 0 && p.z === 0 && (state.elapsed * 3 + skill * 7) % 5 < 0.25) {
    dash = true;
  }

  // Stay within lane
  if (p.y < state.laneTop + 42) steerY += 1.2;
  if (p.y > state.laneBottom - 42) steerY -= 1.2;
  dy = clamp(steerY, -1, 1);

  return { dx, dy, jump, dash };
}

function aiWobblySumo(state, p, skill) {
  const { cx, cy, platformR } = state;
  const distFromCenter = dist(p.x, p.y, cx, cy);
  let dx = 0;
  let dy = 0;
  let dash = false;

  // Priority 1: Don't fall off!
  if (distFromCenter > platformR - 58) {
    const back = normalize(cx - p.x, cy - p.y);
    dx = back.x;
    dy = back.y;
    if (distFromCenter > platformR - 26 && p.dashCd <= 0) dash = true;
    return { dx, dy, jump: false, dash };
  }

  // Dodge bowling balls
  for (const ball of state.bowlers) {
    const d = dist(p.x, p.y, ball.x, ball.y);
    if (d < 130) {
      const away = normalize(p.x - ball.x, p.y - ball.y);
      return { dx: away.x, dy: away.y, jump: false, dash: false };
    }
  }

  // Grab chili if close and safe
  for (const c of state.chilies) {
    if (dist(p.x, p.y, c.x, c.y) < 150 && dist(c.x, c.y, cx, cy) < platformR - 35) {
      const toC = normalize(c.x - p.x, c.y - p.y);
      return { dx: toC.x, dy: toC.y, jump: false, dash: false };
    }
  }

  // Hunt nearest opponent, preferring opponents closer to the edge
  let target = null;
  let bestScore = -Infinity;
  for (const o of state.players) {
    if (o.id === p.id || !o.alive) continue;
    const d = dist(p.x, p.y, o.x, o.y);
    const edgeFactor = dist(o.x, o.y, cx, cy) * 0.7;
    const sc = edgeFactor - d;
    if (sc > bestScore) { bestScore = sc; target = o; }
  }

  if (target) {
    const toT = normalize(target.x - p.x, target.y - p.y);
    dx = toT.x;
    dy = toT.y;
    const d = dist(p.x, p.y, target.x, target.y);
    // Dash-ram if enemy is in range and we're not charging straight off the edge
    const targetOutward = dist(target.x, target.y, cx, cy) > distFromCenter - 15;
    if (d < 115 && d > 38 && p.dashCd <= 0 && (targetOutward || skill > 0.45)) {
      dash = true;
    }
  } else {
    const toC = normalize(cx - p.x, cy - p.y);
    dx = toC.x;
    dy = toC.y;
  }

  return { dx, dy, jump: false, dash };
}

function aiBombTag(state, p, skill) {
  const cx = state.worldWidth / 2;
  const cy = state.worldHeight / 2;
  let dx = 0;
  let dy = 0;
  let dash = false;

  if (p.hasBomb) {
    // Chase closest alive non-bomb player
    let target = null;
    let minD = Infinity;
    for (const o of state.players) {
      if (o.id === p.id || !o.alive || o.hasBomb) continue;
      const d = dist(p.x, p.y, o.x, o.y);
      if (d < minD) { minD = d; target = o; }
    }
    if (target) {
      const toT = normalize(target.x - p.x, target.y - p.y);
      dx = toT.x;
      dy = toT.y;
      if (minD < 150 && minD > 45 && p.dashCd <= 0) dash = true;
    }
  } else {
    // Flee from all bomb holders!
    let fx = 0;
    let fy = 0;
    let nearestBomb = Infinity;
    for (const o of state.players) {
      if (!o.alive || !o.hasBomb) continue;
      const d = dist(p.x, p.y, o.x, o.y);
      if (d < nearestBomb) nearestBomb = d;
      const away = normalize(p.x - o.x, p.y - o.y);
      const w = 1 / Math.max(40, d);
      fx += away.x * w;
      fy += away.y * w;
    }
    // Keep away from walls/corners so we don't get trapped
    if (p.x < 140) fx += 0.008;
    if (p.x > state.worldWidth - 140) fx -= 0.008;
    if (p.y < 140) fy += 0.008;
    if (p.y > state.worldHeight - 140) fy -= 0.008;
    // Slight orbit bias around center
    const toC = normalize(cx - p.x, cy - p.y);
    fx += (-toC.y * (skill > 0.5 ? 1 : -1)) * 0.003;
    fy += (toC.x * (skill > 0.5 ? 1 : -1)) * 0.003;

    const dir = normalize(fx, fy);
    dx = dir.x;
    dy = dir.y;
    if (nearestBomb < 115 && p.dashCd <= 0) dash = true;
  }

  return { dx, dy, jump: false, dash };
}

function aiChaosSoccer(state, p) {
  const myGoal = state.goals.find(g => g.ownerId === p.id);
  if (!myGoal || state.balls.length === 0) return { dx: 0, dy: 0, jump: false, dash: false };

  // Find best scoring ball (gold > normal), or push bomb ball away from own goal
  let bestBall = null;
  let bestVal = -Infinity;
  for (const b of state.balls) {
    const dPlayer = dist(p.x, p.y, b.x, b.y);
    const dGoal = dist(b.x, b.y, myGoal.x, myGoal.y);
    if (b.kind === 'bomb') {
      if (dGoal < 140) {
        const val = 500 - dPlayer;
        if (val > bestVal) { bestVal = val; bestBall = b; }
      }
      continue;
    }
    const weight = b.kind === 'gold' ? 240 : 120;
    const val = weight - dPlayer * 0.9 - dGoal * 0.25;
    if (val > bestVal) { bestVal = val; bestBall = b; }
  }

  if (!bestBall) return { dx: 0, dy: 0, jump: false, dash: false };

  let targetX;
  let targetY;
  let dash = false;

  if (bestBall.kind === 'bomb') {
    // Stand between own goal and bomb ball, kick away!
    const away = normalize(bestBall.x - myGoal.x, bestBall.y - myGoal.y);
    targetX = bestBall.x - away.x * 26;
    targetY = bestBall.y - away.y * 26;
    if (dist(p.x, p.y, bestBall.x, bestBall.y) < 52 && p.dashCd <= 0) dash = true;
  } else {
    // Get behind the ball relative to myGoal so we push it into myGoal!
    const ballToGoal = normalize(myGoal.x - bestBall.x, myGoal.y - bestBall.y);
    const behindX = bestBall.x - ballToGoal.x * 26;
    const behindY = bestBall.y - ballToGoal.y * 26;
    const dToBehind = dist(p.x, p.y, behindX, behindY);
    if (dToBehind < 34) {
      targetX = myGoal.x;
      targetY = myGoal.y;
      if (dist(p.x, p.y, bestBall.x, bestBall.y) < 50 && dist(bestBall.x, bestBall.y, myGoal.x, myGoal.y) < 280 && p.dashCd <= 0) {
        dash = true;
      }
    } else {
      targetX = behindX;
      targetY = behindY;
    }
  }

  const dir = normalize(targetX - p.x, targetY - p.y);
  return { dx: dir.x, dy: dir.y, jump: false, dash };
}

function aiSweeperWipeout(state, p, skill) {
  const { cx, cy, platformR, hubR } = state;
  const rx = p.x - cx;
  const ry = p.y - cy;
  const r = Math.hypot(rx, ry);
  const pAngle = Math.atan2(ry, rx);

  let dx = 0;
  let dy = 0;
  let jump = false;

  // Stay in safe middle ring
  const idealR = (platformR + hubR) * 0.52;
  if (r > platformR - 56) {
    const back = normalize(cx - p.x, cy - p.y);
    dx += back.x * 1.4;
    dy += back.y * 1.4;
  } else if (r < hubR + 38) {
    const out = normalize(rx, ry);
    dx += out.x * 1.2;
    dy += out.y * 1.2;
  } else {
    // Grab nearest safe coin
    let coin = null;
    let minD = 180;
    for (const c of state.coins) {
      const d = dist(p.x, p.y, c.x, c.y);
      if (d < minD) { minD = d; coin = c; }
    }
    if (coin) {
      const toC = normalize(coin.x - p.x, coin.y - p.y);
      dx += toC.x * 0.9;
      dy += toC.y * 0.9;
    } else {
      const radial = normalize(cx - p.x, cy - p.y);
      const diff = (r - idealR) / 80;
      dx += radial.x * diff;
      dy += radial.y * diff;
    }
  }

  // Dodge high bar by moving tangentially away
  if (state.highActive) {
    let diffH = ((pAngle - state.highAngle + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    if (Math.abs(diffH) < 0.75) {
      // High bar rotates negatively (clockwise), run clockwise ahead of it or jump? Move clockwise!
      const tan = normalize(ry, -rx);
      dx += tan.x * 1.6;
      dy += tan.y * 1.6;
    }
  }

  // Jump over low double-sided sweeper bar
  const angA = ((pAngle - state.lowAngle + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  const angB = ((pAngle - (state.lowAngle + Math.PI) + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  const nearestAng = Math.abs(angA) < Math.abs(angB) ? angA : angB;

  // Check if the bar is sweeping toward player within ~0.32 rad
  const approaching = nearestAng * state.lowDir > -0.08 && nearestAng * state.lowDir < 0.36 + skill * 0.1;
  if (approaching && p.z === 0) {
    jump = true;
  }

  const n = normalize(dx, dy);
  return { dx: n.x, dy: n.y, jump, dash: false };
}

export function computeAiInputs(state) {
  const out = {};
  for (const p of state.players) {
    if (!p.isBot || !p.alive || p.finished) continue;
    const skill = hashStr(p.id);
    if (state.eventId === 'hurdle_dash') out[p.id] = aiHurdleDash(state, p, skill);
    else if (state.eventId === 'wobbly_sumo') out[p.id] = aiWobblySumo(state, p, skill);
    else if (state.eventId === 'bomb_tag') out[p.id] = aiBombTag(state, p, skill);
    else if (state.eventId === 'chaos_soccer') out[p.id] = aiChaosSoccer(state, p, skill);
    else if (state.eventId === 'sweeper_wipeout') out[p.id] = aiSweeperWipeout(state, p, skill);
  }
  return out;
}
