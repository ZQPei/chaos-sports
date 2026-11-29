import { EVENT_MAP, clamp, getAvatarMeta, getColorMeta } from './engine/constants.mjs';
import { playSfx } from './audio.mjs';

const ITEM_EMOJI = {
  banana: '🍌',
  rocket: '🚀',
  shockwave: '⚡',
};

export class ArenaRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.prevSnap = null;
    this.currSnap = null;
    this.snapTime = 0;
    this.snapInterval = 1000 / 30;
    this.myPlayerId = null;

    this.cameraX = 0;
    this.shake = 0;
    this.particles = [];
    this.floatTexts = [];
    this.emotes = new Map(); // playerId -> { emoji, until }
    this.lastTime = performance.now();
    this.lastCountdownVal = null;
  }

  reset() {
    this.prevSnap = null;
    this.currSnap = null;
    this.cameraX = 0;
    this.shake = 0;
    this.particles = [];
    this.floatTexts = [];
    this.lastCountdownVal = null;
  }

  setMyPlayerId(id) {
    this.myPlayerId = id;
  }

  pushEmote(playerId, emoji) {
    this.emotes.set(playerId, { emoji, until: performance.now() + 2600 });
  }

  pushSnapshot(msg) {
    const now = performance.now();
    if (this.currSnap && this.currSnap.eventId !== msg.eventId) {
      this.reset();
    }
    if (this.currSnap) {
      const gap = now - this.snapTime;
      if (gap > 10 && gap < 140) {
        this.snapInterval = this.snapInterval * 0.75 + gap * 0.25;
      }
    }
    this.prevSnap = this.currSnap;
    this.currSnap = msg;
    this.snapTime = now;

    if (msg.phase === 'countdown' && msg.countdown !== this.lastCountdownVal && msg.countdown > 0) {
      this.lastCountdownVal = msg.countdown;
      playSfx('countdown');
    }

    if (Array.isArray(msg.fx)) {
      for (const f of msg.fx) this._handleFx(f);
    }
  }

  _handleFx(f) {
    const x = f.x || 0;
    const y = f.y || 0;
    switch (f.type) {
      case 'go':
        playSfx('go');
        this.shake = Math.max(this.shake, 7);
        break;
      case 'jump':
        playSfx('jump');
        this._burst(x, y + 10, '#ffffff', 6, 95, 0.32);
        break;
      case 'dash':
        playSfx('dash');
        this._burst(x, y, '#ffe066', 9, 130, 0.35);
        break;
      case 'hit':
        playSfx('hit');
        this.shake = Math.max(this.shake, (f.power || 1) * 7);
        this._burst(x, y, '#ffbe0b', 12, 180, 0.38);
        this._burst(x, y, '#ffffff', 6, 120, 0.25);
        break;
      case 'boing':
        playSfx('boing');
        this._burst(x, y, '#4cc9f0', 12, 190, 0.42);
        break;
      case 'boost':
        playSfx('boost');
        this._burst(x, y, '#2ec4b6', 10, 150, 0.38);
        break;
      case 'rocket':
        playSfx('rocket');
        this._burst(x, y, '#ff595e', 18, 220, 0.55);
        this._floatText(x, y - 26, '🚀 火箭推进!', '#ff9f1c');
        break;
      case 'shockwave':
        playSfx('shockwave');
        this.shake = Math.max(this.shake, 11);
        this._burst(x, y, '#ffd166', 24, 260, 0.55);
        this._floatText(x, y - 28, '⚡ 冲击波!', '#ffd166');
        break;
      case 'item_banana':
        playSfx('pickup');
        this._floatText(x, y - 20, '🍌 丢香蕉!', '#ffe066');
        break;
      case 'pickup':
        playSfx('pickup');
        this._burst(x, y, '#ffd166', 10, 140, 0.4);
        break;
      case 'clear':
        playSfx('clear');
        this._floatText(x, y - 24, '漂亮跨栏 +加速', '#70e000');
        break;
      case 'trip':
        playSfx('trip');
        this.shake = Math.max(this.shake, 5);
        this._burst(x, y, '#ff595e', 10, 150, 0.4);
        this._floatText(x, y - 26, '绊倒啦!', '#ff595e');
        break;
      case 'banana_slip':
        playSfx('banana_slip');
        this.shake = Math.max(this.shake, 6);
        this._burst(x, y, '#ffe066', 14, 190, 0.5);
        this._floatText(x, y - 28, `${f.name || ''} 滑倒了! 🍌`, '#ffd166');
        break;
      case 'chili':
        playSfx('chili');
        this._burst(x, y, '#ff4d4d', 16, 190, 0.55);
        this._floatText(x, y - 28, '🌶️ 巨无霸模式!', '#ff595e');
        break;
      case 'splash':
        playSfx('splash');
        this.shake = Math.max(this.shake, 8);
        this._burst(x, y, '#90e0ef', 22, 220, 0.7);
        this._burst(x, y, '#ffffff', 12, 160, 0.55);
        this._floatText(x, y - 26, `💦 ${f.name || ''} 落水啦!`, '#90e0ef');
        break;
      case 'bomb_pass':
        playSfx('bomb_pass');
        this._burst(x, y, '#ff9f1c', 12, 160, 0.4);
        this._floatText(x, y - 28, `💣 甩给 ${f.to || ''}!`, '#ffbe0b');
        break;
      case 'boom':
        playSfx('boom');
        this.shake = Math.max(this.shake, 16);
        this._burst(x, y, '#ff595e', 28, 300, 0.75);
        this._burst(x, y, '#ffbe0b', 20, 220, 0.65);
        this._burst(x, y, '#333333', 14, 150, 0.85);
        this._floatText(x, y - 32, f.points ? `💥 炸弹球 ${f.points}!` : `💥 ${f.name || ''} BOOM!`, '#ff595e');
        break;
      case 'kick':
        playSfx('kick');
        this._burst(x, y, '#ffffff', 8, 130, 0.28);
        break;
      case 'goal':
        playSfx('goal');
        this._burst(x, y, f.points >= 3 ? '#ffd166' : '#70e000', 22, 230, 0.65);
        this._floatText(x, y - 28, `${f.name || ''} +${f.points}分!`, f.points >= 3 ? '#ffd166' : '#80ed99');
        break;
      case 'coin':
        playSfx('coin');
        this._burst(x, y, '#ffd166', 10, 140, 0.42);
        this._floatText(x, y - 22, '+10 🪙', '#ffd166');
        break;
      case 'sweep_reverse':
        playSfx('sweep_reverse');
        this.shake = Math.max(this.shake, 6);
        this._floatText(x, y - 40, '🔄 滚木突然反转!', '#ff9f1c');
        break;
      case 'finish':
        playSfx('finish');
        this._burst(x, y, '#ffd166', 24, 240, 0.8);
        this._burst(x, y, '#ff595e', 16, 200, 0.75);
        this._floatText(x, y - 32, `🏁 第 ${f.rank} 名: ${f.name}!`, '#ffd166');
        break;
      default:
        break;
    }
  }

  _burst(x, y, color, count, speed, life) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = (0.35 + Math.random() * 0.75) * speed;
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        r: 3 + Math.random() * 4.5,
        color,
        life,
        maxLife: life,
      });
    }
  }

  _floatText(x, y, text, color = '#ffffff') {
    this.floatTexts.push({ x, y, text, color, life: 1.25, maxLife: 1.25 });
  }

  _interpolatedPlayers(alpha) {
    const curr = this.currSnap?.state?.players || [];
    const prevList = this.prevSnap?.state?.players || [];
    const prevMap = new Map(prevList.map(p => [p.id, p]));
    return curr.map(p => {
      const prev = prevMap.get(p.id);
      if (!prev) return p;
      return {
        ...p,
        x: prev.x + (p.x - prev.x) * alpha,
        y: prev.y + (p.y - prev.y) * alpha,
        z: prev.z + (p.z - prev.z) * alpha,
      };
    });
  }

  render() {
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.lastTime) / 1000);
    this.lastTime = now;

    const ctx = this.ctx;
    const snap = this.currSnap;
    if (!snap || !snap.state) {
      ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      return;
    }

    const st = snap.state;
    const meta = EVENT_MAP[st.eventId] || EVENT_MAP.hurdle_dash;
    const vw = meta.viewportWidth;
    const vh = meta.viewportHeight;
    if (this.canvas.width !== vw || this.canvas.height !== vh) {
      this.canvas.width = vw;
      this.canvas.height = vh;
    }

    const alpha = clamp((now - this.snapTime) / Math.max(16, this.snapInterval), 0, 1.15);
    const players = this._interpolatedPlayers(alpha);

    // Camera follow for side-scrolling hurdle_dash
    if (st.eventId === 'hurdle_dash') {
      const me = players.find(p => p.id === this.myPlayerId);
      const focus = (me && !me.fin) ? me : players.reduce((best, p) => (!best || p.x > best.x ? p : best), null);
      const targetCam = focus ? clamp(focus.x - vw * 0.34, 0, st.w - vw) : 0;
      this.cameraX += (targetCam - this.cameraX) * Math.min(1, dt * 8);
    } else {
      this.cameraX = 0;
    }

    // Screen shake decay
    this.shake = Math.max(0, this.shake - dt * 26);
    const shakeX = this.shake > 0.2 ? (Math.random() - 0.5) * this.shake * 1.4 : 0;
    const shakeY = this.shake > 0.2 ? (Math.random() - 0.5) * this.shake * 1.4 : 0;

    ctx.save();
    ctx.translate(-this.cameraX + shakeX, shakeY);

    // Draw event world background & interactive objects
    if (st.eventId === 'hurdle_dash') this._drawHurdleWorld(ctx, st, now);
    else if (st.eventId === 'wobbly_sumo') this._drawSumoWorld(ctx, st, now);
    else if (st.eventId === 'bomb_tag') this._drawBombWorld(ctx, st, now);
    else if (st.eventId === 'chaos_soccer') this._drawSoccerWorld(ctx, st, now);
    else if (st.eventId === 'sweeper_wipeout') this._drawSweeperWorld(ctx, st, now);

    // Draw players sorted by Y for natural depth
    const sortedPlayers = [...players].sort((a, b) => a.y - b.y);
    for (const p of sortedPlayers) {
      this._drawPlayer(ctx, p, st, now);
    }

    // Sweeper bars drawn ON TOP of grounded players so jumping reads clearly!
    if (st.eventId === 'sweeper_wipeout') {
      this._drawSweeperBars(ctx, st, now);
    }

    // Particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.life -= dt;
      if (pt.life <= 0) { this.particles.splice(i, 1); continue; }
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vx *= 0.94;
      pt.vy *= 0.94;
      const t = pt.life / pt.maxLife;
      ctx.globalAlpha = t;
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.r * (0.4 + t * 0.6), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Floating combat/event texts
    ctx.textAlign = 'center';
    for (let i = this.floatTexts.length - 1; i >= 0; i--) {
      const ft = this.floatTexts[i];
      ft.life -= dt;
      if (ft.life <= 0) { this.floatTexts.splice(i, 1); continue; }
      ft.y -= 34 * dt;
      const t = clamp(ft.life / ft.maxLife, 0, 1);
      ctx.globalAlpha = t;
      ctx.font = '800 18px system-ui, -apple-system, sans-serif';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.85)';
      ctx.strokeText(ft.text, ft.x, ft.y);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, ft.x, ft.y);
    }
    ctx.globalAlpha = 1;

    ctx.restore();

    // Screen-space HUD overlays (minimap for hurdle, countdown banner)
    if (st.eventId === 'hurdle_dash') {
      this._drawHurdleMinimap(ctx, st, players, vw);
    }
    if (snap.phase === 'countdown') {
      this._drawCountdownOverlay(ctx, vw, vh, snap.countdown, meta);
    }
  }

  _drawHurdleWorld(ctx, st, now) {
    const { w, h, laneTop, laneBottom, finishX } = st;
    // Stadium grass border
    ctx.fillStyle = '#38b000';
    ctx.fillRect(0, 0, w, h);

    // Top spectator banner strip with colorful pennants
    ctx.fillStyle = '#1d3557';
    ctx.fillRect(0, 0, w, laneTop - 10);
    const flagColors = ['#ff595e', '#ffca3a', '#8ac926', '#1982c4', '#ff4d94'];
    for (let fx = 20; fx < w; fx += 52) {
      ctx.fillStyle = flagColors[(fx / 52) % flagColors.length | 0];
      ctx.beginPath();
      ctx.moveTo(fx, 14);
      ctx.lineTo(fx + 32, 14);
      ctx.lineTo(fx + 16, 40 + Math.sin(now * 0.005 + fx) * 3);
      ctx.closePath();
      ctx.fill();
    }

    // Track surface
    ctx.fillStyle = '#e76f51';
    ctx.fillRect(0, laneTop, w, laneBottom - laneTop);

    // Alternating track lanes
    const laneCount = 6;
    const lh = (laneBottom - laneTop) / laneCount;
    for (let i = 0; i < laneCount; i++) {
      if (i % 2 === 1) {
        ctx.fillStyle = 'rgba(255,255,255,0.06)';
        ctx.fillRect(0, laneTop + i * lh, w, lh);
      }
      ctx.strokeStyle = 'rgba(255,255,255,0.48)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, laneTop + i * lh);
      ctx.lineTo(w, laneTop + i * lh);
      ctx.stroke();
    }
    // White track borders
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, laneTop - 6, w, 6);
    ctx.fillRect(0, laneBottom, w, 6);

    // Start line & distance markers
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.fillRect(140, laneTop, 6, laneBottom - laneTop);
    ctx.font = '700 14px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.65)';
    ctx.textAlign = 'center';
    for (let mx = 600; mx < finishX; mx += 500) {
      ctx.fillRect(mx, laneTop, 2, laneBottom - laneTop);
      ctx.fillText(`${Math.round((mx / finishX) * 100)}m`, mx, laneBottom + 24);
    }

    // Checkered Finish Line
    const sq = 18;
    for (let y = laneTop; y < laneBottom; y += sq) {
      for (let col = 0; col < 2; col++) {
        ctx.fillStyle = ((Math.floor((y - laneTop) / sq) + col) % 2 === 0) ? '#ffffff' : '#111827';
        ctx.fillRect(finishX + col * sq, y, sq, Math.min(sq, laneBottom - y));
      }
    }

    // Mud puddles
    for (const [mx, my, rx, ry] of st.muds || []) {
      ctx.fillStyle = '#6c492c';
      ctx.beginPath();
      ctx.ellipse(mx, my, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#4a311c';
      ctx.lineWidth = 3;
      ctx.stroke();
    }

    // Boost pads
    for (const [px, py, pw, ph] of st.pads || []) {
      ctx.fillStyle = '#06d6a0';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.roundRect(px, py, pw, ph, 8);
      ctx.fill();
      ctx.stroke();

      // Animated chevrons
      const shift = ((now * 0.08) % 18);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3;
      for (let k = 0; k < 2; k++) {
        const cx = px + 14 + k * 22 + shift * 0.4;
        ctx.beginPath();
        ctx.moveTo(cx - 6, py + 10);
        ctx.lineTo(cx + 4, py + ph / 2);
        ctx.lineTo(cx - 6, py + ph - 10);
        ctx.stroke();
      }
    }

    // Mystery boxes
    for (const [bx, by] of st.boxes || []) {
      const bob = Math.sin(now * 0.008 + bx) * 4;
      ctx.save();
      ctx.translate(bx, by + bob);
      ctx.fillStyle = '#ffd166';
      ctx.strokeStyle = '#92400e';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(-17, -17, 34, 34, 8);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#92400e';
      ctx.font = '900 20px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('?', 0, 1);
      ctx.restore();
    }

    // Bananas
    for (const [bx, by] of st.bananas || []) {
      ctx.font = '26px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('🍌', bx, by);
    }

    // Hurdles
    for (const [hx, hy, hw, hh] of st.hurdles || []) {
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.fillRect(hx + 6, hy + 4, hw, hh);
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.roundRect(hx, hy, hw, hh, 5);
      ctx.fill();
      ctx.stroke();
      // Red warning stripes
      ctx.fillStyle = '#ef476f';
      for (let sy = hy + 6; sy < hy + hh - 8; sy += 22) {
        ctx.fillRect(hx + 2, sy, hw - 4, 10);
      }
    }
  }

  _drawHurdleMinimap(ctx, st, players, vw) {
    const barW = 360;
    const barH = 14;
    const x0 = (vw - barW) / 2;
    const y0 = 18;
    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
    ctx.beginPath();
    ctx.roundRect(x0 - 12, y0 - 8, barW + 24, barH + 16, 14);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.beginPath();
    ctx.roundRect(x0, y0, barW, barH, 7);
    ctx.fill();
    for (const p of players) {
      const frac = clamp((p.x - 110) / (st.finishX - 110), 0, 1);
      const px = x0 + frac * barW;
      const col = getColorMeta(p.color).hex;
      ctx.fillStyle = col;
      ctx.strokeStyle = p.id === this.myPlayerId ? '#ffffff' : '#0f172a';
      ctx.lineWidth = p.id === this.myPlayerId ? 2.5 : 1.5;
      ctx.beginPath();
      ctx.arc(px, y0 + barH / 2, p.id === this.myPlayerId ? 7.5 : 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  _drawSumoWorld(ctx, st, now) {
    const { w, h, cx, cy, platformR } = st;
    // Pool water background
    const grad = ctx.createRadialGradient(cx, cy, 40, cx, cy, 560);
    grad.addColorStop(0, '#00b4d8');
    grad.addColorStop(1, '#023e8a');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Animated water ripples
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 3;
    for (let i = 0; i < 3; i++) {
      const rr = platformR + 18 + ((now * 0.04 + i * 38) % 110);
      ctx.globalAlpha = clamp(1 - (rr - platformR) / 120, 0, 0.35);
      ctx.beginPath();
      ctx.arc(cx, cy, rr, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Floating wooden sumo ring shadow
    ctx.fillStyle = 'rgba(0, 20, 60, 0.35)';
    ctx.beginPath();
    ctx.arc(cx + 8, cy + 12, platformR + 4, 0, Math.PI * 2);
    ctx.fill();

    // Main arena deck
    ctx.fillStyle = '#f4d35e';
    ctx.beginPath();
    ctx.arc(cx, cy, platformR, 0, Math.PI * 2);
    ctx.fill();

    // Inner sumo circle markings
    ctx.strokeStyle = 'rgba(180, 83, 9, 0.32)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, cy, platformR * 0.55, 0, Math.PI * 2);
    ctx.stroke();

    // Danger outer rim pulsing red
    const dangerPulse = 0.55 + 0.35 * Math.sin(now * 0.01);
    ctx.strokeStyle = `rgba(239, 71, 111, ${dangerPulse})`;
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(20, platformR - 7), 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = '#78350f';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, cy, platformR, 0, Math.PI * 2);
    ctx.stroke();

    // Bumpers
    for (const [bx, by, br, pulse] of st.bumpers || []) {
      const rad = br * (1 + pulse * 0.35);
      ctx.fillStyle = '#ef476f';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(bx, by, rad, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffd166';
      ctx.beginPath();
      ctx.arc(bx, by, rad * 0.45, 0, Math.PI * 2);
      ctx.fill();
    }

    // Chilies
    for (const [px, py] of st.chilies || []) {
      const bob = Math.sin(now * 0.01 + px) * 4;
      ctx.fillStyle = 'rgba(255, 89, 94, 0.28)';
      ctx.beginPath();
      ctx.arc(px, py, 20, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = '26px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('🌶️', px, py + bob);
    }

    // Bowling balls
    for (const [bx, by, br] of st.bowlers || []) {
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.beginPath();
      ctx.ellipse(bx + 4, by + br * 0.7, br, br * 0.5, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#1e293b';
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(bx, by, br, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Finger holes
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.arc(bx - 5, by - 5, 3, 0, Math.PI * 2);
      ctx.arc(bx + 5, by - 5, 3, 0, Math.PI * 2);
      ctx.arc(bx, by + 4, 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  _drawBombWorld(ctx, st, now) {
    const { w, h, bombTimer } = st;
    // Gym wooden court
    ctx.fillStyle = '#2b2d42';
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = '#e9c46a';
    ctx.strokeStyle = '#f4a261';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.roundRect(36, 36, w - 72, h - 72, 24);
    ctx.fill();
    ctx.stroke();

    // Court stripes
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(w / 2, 40);
    ctx.lineTo(w / 2, h - 40);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, 76, 0, Math.PI * 2);
    ctx.stroke();

    // Urgent red flash when bomb < 3s
    if (bombTimer > 0 && bombTimer <= 3) {
      const alpha = (0.5 + 0.5 * Math.sin(now * 0.025)) * 0.16;
      ctx.fillStyle = `rgba(239, 35, 60, ${alpha})`;
      ctx.fillRect(36, 36, w - 72, h - 72);
    }

    // Bounce trampolines
    for (const [px, py, pr, pulse] of st.pads || []) {
      const rad = pr * (1 + pulse * 0.35);
      ctx.fillStyle = '#4cc9f0';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(px, py, rad, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.font = '20px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('⚡', px, py);
    }

    // Pillars
    for (const [px, py, pr] of st.pillars || []) {
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.beginPath();
      ctx.arc(px + 5, py + 7, pr, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#457b9d';
      ctx.strokeStyle = '#1d3557';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(px, py, pr, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Big center bomb countdown display
    if (st.roundPause <= 0 && bombTimer > 0) {
      ctx.save();
      ctx.font = '900 32px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = bombTimer <= 3 ? '#d90429' : 'rgba(29, 53, 87, 0.35)';
      ctx.fillText(`💣 ${bombTimer.toFixed(1)}s`, w / 2, h / 2);
      ctx.restore();
    }
  }

  _drawSoccerWorld(ctx, st, now) {
    const { w, h } = st;
    // Stadium green turf
    ctx.fillStyle = '#1b4332';
    ctx.fillRect(0, 0, w, h);

    // Alternating mowed grass strips
    const innerX = 32;
    const innerY = 32;
    const innerW = w - 64;
    const innerH = h - 64;
    const stripes = 12;
    const sw = innerW / stripes;
    for (let i = 0; i < stripes; i++) {
      ctx.fillStyle = i % 2 === 0 ? '#40916c' : '#52b788';
      ctx.fillRect(innerX + i * sw, innerY, sw, innerH);
    }

    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.lineWidth = 4;
    ctx.strokeRect(innerX, innerY, innerW, innerH);

    // Center pitch markings
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, 64, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, 6, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();

    // Player goal rings
    for (const g of st.goals || []) {
      const col = getColorMeta(g.color).hex;
      const p = st.players.find(pl => pl.id === g.id);
      ctx.save();
      ctx.fillStyle = col + '38';
      ctx.strokeStyle = col;
      ctx.lineWidth = g.id === this.myPlayerId ? 6 : 4;
      ctx.beginPath();
      ctx.arc(g.x, g.y, g.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Dashed inner net ring
      ctx.setLineDash([6, 6]);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(g.x, g.y, g.r - 8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Owner score badge
      ctx.font = '800 13px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = 'rgba(15,23,42,0.85)';
      ctx.lineWidth = 3.5;
      const label = `${g.name} (${p ? p.sc : 0})`;
      ctx.strokeText(label, g.x, g.y + g.r + 16);
      ctx.fillText(label, g.x, g.y + g.r + 16);
      ctx.restore();
    }

    // Soccer / Gold / Bomb balls
    for (const [, kind, bx, by, br] of st.balls || []) {
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.beginPath();
      ctx.ellipse(bx + 3, by + br * 0.75, br, br * 0.45, 0, 0, Math.PI * 2);
      ctx.fill();

      if (kind === 'gold') {
        const glow = 0.35 + 0.25 * Math.sin(now * 0.012);
        ctx.fillStyle = `rgba(255, 209, 102, ${glow})`;
        ctx.beginPath();
        ctx.arc(bx, by, br + 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffd166';
        ctx.strokeStyle = '#b45309';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(bx, by, br, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.font = '18px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('⭐', bx, by + 1);
      } else if (kind === 'bomb') {
        ctx.fillStyle = '#1e293b';
        ctx.strokeStyle = '#ef476f';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(bx, by, br, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.font = '20px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('💣', bx, by + 1);
      } else {
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(bx, by, br, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.font = '20px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('⚽', bx, by + 1);
      }
    }
  }

  _drawSweeperWorld(ctx, st, now) {
    const { w, h, cx, cy, platformR, hubR, reverseWarn } = st;
    // Sky-high neon stage backdrop
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#10002b');
    grad.addColorStop(0.5, '#240046');
    grad.addColorStop(1, '#3c096c');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Decorative stars
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    for (let i = 0; i < 24; i++) {
      const sx = ((i * 197) % w);
      const sy = ((i * 113) % h);
      ctx.beginPath();
      ctx.arc(sx, sy, (i % 3) + 1.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Platform drop shadow
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath();
    ctx.arc(cx, cy + 16, platformR + 6, 0, Math.PI * 2);
    ctx.fill();

    // Main circular neon deck
    const deckGrad = ctx.createRadialGradient(cx, cy, hubR, cx, cy, platformR);
    deckGrad.addColorStop(0, '#48bfe3');
    deckGrad.addColorStop(0.75, '#5390d9');
    deckGrad.addColorStop(1, '#7400b8');
    ctx.fillStyle = deckGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, platformR, 0, Math.PI * 2);
    ctx.fill();

    // Concentric rings
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cy, platformR * 0.6, 0, Math.PI * 2);
    ctx.stroke();

    // Glowing outer border
    ctx.strokeStyle = reverseWarn > 0 ? '#ffd166' : '#80ffdb';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(cx, cy, platformR, 0, Math.PI * 2);
    ctx.stroke();

    // Coins
    for (const [kx, ky] of st.coins || []) {
      const pulse = 1 + Math.sin(now * 0.012 + kx) * 0.12;
      ctx.save();
      ctx.translate(kx, ky);
      ctx.scale(pulse, pulse);
      ctx.fillStyle = '#ffd166';
      ctx.strokeStyle = '#b45309';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#92400e';
      ctx.font = '900 13px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('★', 0, 1);
      ctx.restore();
    }

    if (reverseWarn > 0) {
      ctx.font = '900 22px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffd166';
      ctx.fillText('⚠️ 滚木即将反转!', cx, 52);
    }
  }

  _drawSweeperBars(ctx, st) {
    const { cx, cy, platformR, hubR, lowAngle, highAngle, highActive } = st;
    const len = platformR + 14;

    // Low double-sided red sweeper bar (jumpable!)
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(lowAngle);
    ctx.fillStyle = 'rgba(0,0,0,0.32)';
    ctx.fillRect(-len, -4, len * 2, 16);
    ctx.fillStyle = '#ff2a5f';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(-len, -9, len * 2, 18, 9);
    ctx.fill();
    ctx.stroke();
    // Yellow hazard stripes
    ctx.fillStyle = '#ffd166';
    for (let sx = -len + 24; sx < len - 24; sx += 36) {
      if (Math.abs(sx) < hubR + 8) continue;
      ctx.fillRect(sx, -7, 12, 14);
    }
    ctx.restore();

    // High purple sweeper bar (single arm, pushes even mid-air)
    if (highActive) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(highAngle);
      ctx.fillStyle = '#b5179e';
      ctx.strokeStyle = '#f72585';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(0, -12, len - 4, 24, 12);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 12px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('⚡ 高位横杆 ⚡', len * 0.55, 0);
      ctx.restore();
    }

    // Center mechanical hub
    ctx.fillStyle = '#1e293b';
    ctx.strokeStyle = '#ffd166';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(cx, cy, hubR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ffd166';
    ctx.beginPath();
    ctx.arc(cx, cy, 10, 0, Math.PI * 2);
    ctx.fill();
  }

  _drawPlayer(ctx, p, st, now) {
    if (!p.al) return;
    const isMe = p.id === this.myPlayerId;
    const col = getColorMeta(p.color);
    const av = getAvatarMeta(p.avatar);
    const jumpLift = p.z * 0.85;
    const scale = 1 + (p.z / 160) * 0.25;

    ctx.save();

    // Ground shadow
    const shadowScale = clamp(1 - p.z / 180, 0.45, 1);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.32)';
    ctx.beginPath();
    ctx.ellipse(p.x, p.y + p.r * 0.72, p.r * 0.95 * shadowScale, p.r * 0.48 * shadowScale, 0, 0, Math.PI * 2);
    ctx.fill();

    // Highlight ring for local player
    if (isMe) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.arc(p.x, p.y + 4, p.r + 8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Aura for boost / giant / dash / bomb
    if (p.bo || p.gi) {
      ctx.fillStyle = p.gi ? 'rgba(255, 89, 94, 0.35)' : 'rgba(6, 214, 160, 0.35)';
      ctx.beginPath();
      ctx.arc(p.x, p.y - jumpLift, p.r + 10 + Math.sin(now * 0.02) * 3, 0, Math.PI * 2);
      ctx.fill();
    }
    if (p.bm) {
      const pulse = 1 + Math.sin(now * 0.025) * 0.16;
      ctx.strokeStyle = '#ff2a5f';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(p.x, p.y - jumpLift, (p.r + 12) * pulse, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.translate(p.x, p.y - jumpLift);
    ctx.scale(scale, scale);

    // Wobbly run bounce when moving
    const speed = Math.hypot(p.vx, p.vy);
    if (speed > 25 && p.z === 0) {
      const wobble = Math.sin(now * 0.022 + p.x * 0.05) * 0.09;
      ctx.scale(1 + wobble, 1 - wobble);
    }

    if (p.st) {
      ctx.rotate(p.sp || Math.sin(now * 0.04) * 0.45);
    }

    // Main cartoon body circle
    ctx.fillStyle = col.hex;
    ctx.strokeStyle = isMe ? '#ffffff' : '#0f172a';
    ctx.lineWidth = isMe ? 4 : 3;
    ctx.beginPath();
    ctx.arc(0, 0, p.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Gloss highlight
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.beginPath();
    ctx.ellipse(-p.r * 0.28, -p.r * 0.34, p.r * 0.38, p.r * 0.2, -0.5, 0, Math.PI * 2);
    ctx.fill();

    // Avatar face emoji
    ctx.font = `${Math.round(p.r * 1.15)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(av.emoji, 0, 1);

    // Stun spinning stars
    if (p.st) {
      for (let k = 0; k < 3; k++) {
        const a = now * 0.012 + (k * Math.PI * 2) / 3;
        ctx.font = '13px system-ui, sans-serif';
        ctx.fillText('⭐', Math.cos(a) * (p.r + 5), -p.r - 4 + Math.sin(a) * 5);
      }
    }

    // Held bomb overhead
    if (p.bm) {
      const bounce = Math.sin(now * 0.03) * 3;
      ctx.font = '26px system-ui, sans-serif';
      ctx.fillText('💣', 0, -p.r - 18 + bounce);
    }

    // Held item badge in hurdle_dash
    if (p.it && ITEM_EMOJI[p.it]) {
      ctx.fillStyle = '#0f172a';
      ctx.strokeStyle = '#ffd166';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(p.r + 4, -p.r + 2, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.font = '15px system-ui, sans-serif';
      ctx.fillText(ITEM_EMOJI[p.it], p.r + 4, -p.r + 3);
    }

    ctx.restore();

    // Player name tag
    ctx.save();
    ctx.font = isMe ? '800 13px system-ui, sans-serif' : '700 12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    const labelY = p.y - jumpLift - p.r - (p.bm ? 34 : 12);
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.88)';
    const tag = isMe ? `▼ ${p.name}` : p.name;
    ctx.strokeText(tag, p.x, labelY);
    ctx.fillStyle = isMe ? '#ffd166' : '#ffffff';
    ctx.fillText(tag, p.x, labelY);

    // Emote bubble above player!
    const em = this.emotes.get(p.id);
    if (em && em.until > now) {
      const ey = labelY - 26;
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.roundRect(p.x - 18, ey - 16, 36, 30, 12);
      ctx.fill();
      ctx.stroke();
      ctx.font = '20px system-ui, sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillText(em.emoji, p.x, ey);
    }
    ctx.restore();
  }

  _drawCountdownOverlay(ctx, vw, vh, count, meta) {
    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.42)';
    ctx.fillRect(0, 0, vw, vh);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    ctx.font = '900 32px system-ui, sans-serif';
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#0f172a';
    const title = `${meta.icon} ${meta.name}`;
    ctx.strokeText(title, vw / 2, vh * 0.3);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(title, vw / 2, vh * 0.3);

    ctx.font = '700 17px system-ui, sans-serif';
    ctx.strokeText(meta.tagline, vw / 2, vh * 0.39);
    ctx.fillStyle = '#ffd166';
    ctx.fillText(meta.tagline, vw / 2, vh * 0.39);

    ctx.font = '900 96px system-ui, sans-serif';
    ctx.lineWidth = 10;
    const text = count > 0 ? String(count) : 'GO!';
    ctx.strokeText(text, vw / 2, vh * 0.58);
    ctx.fillStyle = count === 1 ? '#ff595e' : '#ffd166';
    ctx.fillText(text, vw / 2, vh * 0.58);

    ctx.font = '700 14px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.fillText(meta.controls, vw / 2, vh * 0.76);
    ctx.restore();
  }
}
