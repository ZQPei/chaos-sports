import {
  AVATARS,
  BOT_NAMES,
  COLORS,
  EMOTES,
  EVENT_MAP,
  EVENTS,
  MAX_PLAYERS,
  MIN_PLAYERS,
  TICK_DT,
  sanitizeName,
} from './constants.mjs';
import { computeAiInputs } from './ai.mjs';
import { computeEventRankings, createEventState, serializeEventState, stepEventState } from './events.mjs';

const ROOM_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function generateRoomCode() {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let code = '';
  for (let i = 0; i < 6; i++) code += ROOM_ALPHABET[bytes[i] % ROOM_ALPHABET.length];
  return code;
}

export function generateToken() {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

export function normalizeRoomCode(raw) {
  return String(raw ?? '').trim().toUpperCase();
}

export class ChaosRoom {
  constructor(id, { onBroadcast } = {}) {
    this.id = id;
    this.onBroadcast = onBroadcast || (() => {});
    this.phase = 'lobby'; // 'lobby' | 'countdown' | 'playing' | 'event_result' | 'podium'
    this.members = []; // { id, name, avatar, color, isBot, ready, connected, token, totalScore, stats }
    this.ownerId = null;
    this.nextSeq = 1;
    this.touched = Date.now();

    this.eventQueue = EVENTS.map(e => e.id);
    this.eventIndex = 0;
    this.tick = 0;
    this.countdown = 0;
    this.resultTimer = 0;
    this.eventState = null;
    this.lastEventRankings = [];
    this.history = []; // per-event results
    this.inputs = {}; // playerId -> { dx, dy, jump, dash, item, jumpQueued, dashQueued }
  }

  _pickUnusedAvatar() {
    const used = new Set(this.members.map(m => m.avatar));
    const found = AVATARS.find(a => !used.has(a.id));
    return found ? found.id : AVATARS[this.members.length % AVATARS.length].id;
  }

  _pickUnusedColor() {
    const used = new Set(this.members.map(m => m.color));
    const found = COLORS.find(c => !used.has(c.id));
    return found ? found.id : COLORS[this.members.length % COLORS.length].id;
  }

  _pickBotName() {
    const used = new Set(this.members.map(m => m.name));
    const available = BOT_NAMES.filter(n => !used.has(n));
    if (available.length > 0) return available[Math.floor(Math.random() * available.length)];
    return `AI选手${this.nextSeq}`;
  }

  _emptyStats() {
    return { slips: 0, knockouts: 0, bombPasses: 0, goals: 0, coins: 0, hurdlesCleared: 0, wins: 0 };
  }

  getOwnerId() {
    if (this.ownerId && this.members.some(m => m.id === this.ownerId && !m.isBot)) {
      return this.ownerId;
    }
    const firstHuman = this.members.find(m => !m.isBot);
    this.ownerId = firstHuman ? firstHuman.id : null;
    return this.ownerId;
  }

  hasHumanMembers() {
    return this.members.some(m => !m.isBot);
  }

  hasConnectedHumans() {
    return this.members.some(m => !m.isBot && m.connected);
  }

  findByToken(token) {
    if (!token) return null;
    return this.members.find(m => !m.isBot && m.token === token) || null;
  }

  findById(id) {
    return this.members.find(m => m.id === id) || null;
  }

  joinHuman({ name, avatar, color, token }) {
    this.touched = Date.now();
    const existing = this.findByToken(token);
    if (existing) {
      existing.connected = true;
      if (name) existing.name = sanitizeName(name, existing.name);
      this.broadcastLobby();
      return { member: existing, rejoined: true };
    }

    if (this.phase !== 'lobby') {
      return { error: '运动会已经开赛，暂时无法中途加入！' };
    }
    if (this.members.length >= MAX_PLAYERS) {
      // If there's a bot, replace one bot to let a real friend join!
      const botIdx = this.members.findIndex(m => m.isBot);
      if (botIdx >= 0) {
        this.members.splice(botIdx, 1);
      } else {
        return { error: `房间已满（最多 ${MAX_PLAYERS} 人）。` };
      }
    }

    const baseName = sanitizeName(name, `选手${this.nextSeq}`);
    let finalName = baseName;
    let suffix = 2;
    while (this.members.some(m => m.name === finalName)) {
      finalName = `${baseName.slice(0, 10)}${suffix++}`;
    }

    const validAvatar = AVATARS.some(a => a.id === avatar) ? avatar : this._pickUnusedAvatar();
    const validColor = COLORS.some(c => c.id === color) ? color : this._pickUnusedColor();

    const member = {
      id: 'p' + (this.nextSeq++),
      name: finalName,
      avatar: validAvatar,
      color: validColor,
      isBot: false,
      ready: false,
      connected: true,
      token: generateToken(),
      totalScore: 0,
      stats: this._emptyStats(),
    };
    this.members.push(member);
    if (!this.getOwnerId()) this.ownerId = member.id;
    this.broadcastLobby();
    return { member, rejoined: false };
  }

  markDisconnected(playerId) {
    const m = this.findById(playerId);
    if (!m || m.isBot) return;
    m.connected = false;
    this.touched = Date.now();
    if (this.phase === 'lobby') {
      // Remove disconnected player in lobby after marking so seats stay tidy
      this.members = this.members.filter(x => x.id !== playerId);
      if (this.ownerId === playerId) this.getOwnerId();
    }
    this.broadcastLobby();
  }

  leaveMember(playerId) {
    const m = this.findById(playerId);
    if (!m || m.isBot) return;
    this.members = this.members.filter(x => x.id !== playerId);
    delete this.inputs[playerId];
    if (this.ownerId === playerId) this.getOwnerId();
    this.touched = Date.now();
    this.broadcastLobby();
  }

  updateProfile(playerId, { name, avatar, color }) {
    const m = this.findById(playerId);
    if (!m || this.phase !== 'lobby') return;
    if (typeof name === 'string' && name.trim()) {
      m.name = sanitizeName(name, m.name);
    }
    if (AVATARS.some(a => a.id === avatar)) m.avatar = avatar;
    if (COLORS.some(c => c.id === color)) m.color = color;
    this.touched = Date.now();
    this.broadcastLobby();
  }

  setReady(playerId, ready) {
    const m = this.findById(playerId);
    if (!m || this.phase !== 'lobby') return;
    m.ready = Boolean(ready);
    this.touched = Date.now();
    this.broadcastLobby();
  }

  addBot(requesterId) {
    if (requesterId && requesterId !== this.getOwnerId()) return { error: '只有房主可以添加 AI 选手。' };
    if (this.phase !== 'lobby') return { error: '比赛已开始，无法调整选手。' };
    if (this.members.length >= MAX_PLAYERS) return { error: `已达人数上限（${MAX_PLAYERS} 人）。` };

    const bot = {
      id: 'b' + (this.nextSeq++),
      name: this._pickBotName(),
      avatar: this._pickUnusedAvatar(),
      color: this._pickUnusedColor(),
      isBot: true,
      ready: true,
      connected: true,
      token: '',
      totalScore: 0,
      stats: this._emptyStats(),
    };
    this.members.push(bot);
    this.touched = Date.now();
    this.broadcastLobby();
    return { bot };
  }

  removeMember(requesterId, targetId) {
    if (requesterId && requesterId !== this.getOwnerId()) return { error: '只有房主可以移除选手。' };
    if (this.phase !== 'lobby') return { error: '比赛已开始，无法移除选手。' };
    if (targetId === requesterId) return { error: '不能踢出自己。' };
    this.members = this.members.filter(m => m.id !== targetId);
    this.touched = Date.now();
    this.broadcastLobby();
    return { ok: true };
  }

  updateConfig(requesterId, { eventIds }) {
    if (requesterId && requesterId !== this.getOwnerId()) return { error: '只有房主可以修改赛程。' };
    if (this.phase !== 'lobby') return { error: '比赛进行中无法修改赛程。' };
    if (Array.isArray(eventIds)) {
      const valid = eventIds.filter(id => Boolean(EVENT_MAP[id]));
      if (valid.length > 0) {
        this.eventQueue = valid.slice(0, 8);
      }
    }
    this.touched = Date.now();
    this.broadcastLobby();
    return { ok: true };
  }

  startTournament(requesterId) {
    if (requesterId && requesterId !== this.getOwnerId()) return { error: '只有房主可以发令开赛！' };
    if (this.phase !== 'lobby' && this.phase !== 'podium') return { error: '比赛正在进行中。' };
    if (this.members.length < MIN_PLAYERS) {
      return { error: `至少需要 ${MIN_PLAYERS} 名选手才能开赛（可以添加 AI 补位）。` };
    }
    if (this.eventQueue.length === 0) {
      this.eventQueue = EVENTS.map(e => e.id);
    }

    for (const m of this.members) {
      m.totalScore = 0;
      m.stats = this._emptyStats();
    }
    this.history = [];
    this.eventIndex = 0;
    this.tick = 0;
    this._startCurrentEvent();
    return { ok: true };
  }

  _startCurrentEvent() {
    const eventId = this.eventQueue[this.eventIndex];
    this.eventState = createEventState(eventId, this.members, (Date.now() ^ (this.eventIndex * 9973)) >>> 0);
    this.phase = 'countdown';
    this.countdown = 3.2;
    this.inputs = {};
    this.touched = Date.now();
    this.broadcastLobby();
    this._broadcastSnapshot();
  }

  nextEvent(requesterId) {
    if (requesterId && requesterId !== this.getOwnerId()) return { error: '只有房主可以提前切换项目。' };
    if (this.phase !== 'event_result') return { error: '当前不在项目结算界面。' };
    this._advanceFromResult();
    return { ok: true };
  }

  backToLobby(requesterId) {
    if (requesterId && requesterId !== this.getOwnerId()) return { error: '只有房主可以返回大厅。' };
    this.phase = 'lobby';
    this.eventState = null;
    this.inputs = {};
    for (const m of this.members) {
      if (!m.isBot) m.ready = false;
    }
    this.touched = Date.now();
    this.broadcastLobby();
    return { ok: true };
  }

  handleInput(playerId, data) {
    if (this.phase !== 'playing' && this.phase !== 'countdown') return;
    const prev = this.inputs[playerId] || {};
    this.inputs[playerId] = {
      dx: Number(data.dx) || 0,
      dy: Number(data.dy) || 0,
      jump: Boolean(data.jump) || Boolean(prev.jumpQueued),
      dash: Boolean(data.dash) || Boolean(prev.dashQueued),
      item: Boolean(data.item),
      jumpQueued: Boolean(data.jump) || Boolean(prev.jumpQueued),
      dashQueued: Boolean(data.dash) || Boolean(prev.dashQueued),
    };
  }

  handleEmote(playerId, emoji) {
    if (!EMOTES.includes(emoji)) return;
    const m = this.findById(playerId);
    if (!m) return;
    this.onBroadcast({ type: 'emote', playerId: m.id, emoji });
  }

  isActive() {
    return this.phase === 'countdown' || this.phase === 'playing' || this.phase === 'event_result';
  }

  step(dt = TICK_DT) {
    if (!this.isActive()) return;
    this.tick += 1;

    if (this.phase === 'countdown') {
      this.countdown -= dt;
      if (this.countdown <= 0) {
        this.countdown = 0;
        this.phase = 'playing';
        if (this.eventState) {
          this.eventState.fx = [{ type: 'go' }];
        }
      }
      if (this.tick % 2 === 0 || this.phase === 'playing') {
        this._broadcastSnapshot();
      }
      return;
    }

    if (this.phase === 'playing' && this.eventState) {
      // Combine human inputs and AI inputs
      const aiInputs = computeAiInputs(this.eventState);
      const merged = { ...aiInputs };
      for (const m of this.members) {
        if (m.isBot) continue;
        const inp = this.inputs[m.id];
        if (inp) {
          merged[m.id] = {
            dx: inp.dx,
            dy: inp.dy,
            jump: inp.jumpQueued,
            dash: inp.dashQueued,
            item: inp.item,
          };
          // Consume edge-triggered jump/dash queues
          inp.jumpQueued = false;
          inp.dashQueued = false;
          inp.item = false;
        }
      }

      stepEventState(this.eventState, merged, dt);
      this._broadcastSnapshot();

      if (this.eventState.over) {
        this._finishCurrentEvent();
      }
      return;
    }

    if (this.phase === 'event_result') {
      this.resultTimer -= dt;
      if (this.resultTimer <= 0) {
        this._advanceFromResult();
      }
    }
  }

  _finishCurrentEvent() {
    const rankings = computeEventRankings(this.eventState);
    this.lastEventRankings = rankings;

    for (const r of rankings) {
      const m = this.findById(r.id);
      if (!m) continue;
      m.totalScore += r.points;
      if (r.rank === 1) m.stats.wins += 1;
      for (const k of Object.keys(r.stats)) {
        m.stats[k] = (m.stats[k] || 0) + r.stats[k];
      }
    }

    this.history.push({
      eventId: this.eventState.eventId,
      rankings,
    });

    const isFinal = this.eventIndex >= this.eventQueue.length - 1;
    const nextEventId = isFinal ? null : this.eventQueue[this.eventIndex + 1];
    this.phase = 'event_result';
    this.resultTimer = 6.5;
    this.touched = Date.now();

    this.onBroadcast({
      type: 'event_result',
      eventId: this.eventState.eventId,
      eventIndex: this.eventIndex,
      totalEvents: this.eventQueue.length,
      rankings,
      standings: this.getStandings(),
      nextEventId,
      isFinal,
    });
  }

  _advanceFromResult() {
    if (this.eventIndex < this.eventQueue.length - 1) {
      this.eventIndex += 1;
      this._startCurrentEvent();
    } else {
      this.phase = 'podium';
      this.eventState = null;
      this.touched = Date.now();
      this.onBroadcast({
        type: 'podium',
        standings: this.getStandings(),
        awards: this.computeFunAwards(),
        history: this.history,
      });
      this.broadcastLobby();
    }
  }

  getStandings() {
    return [...this.members]
      .sort((a, b) => b.totalScore - a.totalScore || b.stats.wins - a.stats.wins)
      .map((m, i) => ({
        id: m.id,
        name: m.name,
        avatar: m.avatar,
        color: m.color,
        isBot: m.isBot,
        rank: i + 1,
        totalScore: m.totalScore,
        wins: m.stats.wins,
        stats: { ...m.stats },
      }));
  }

  computeFunAwards() {
    const awards = [];
    const pickTop = (field, title, icon, descFn) => {
      let best = null;
      for (const m of this.members) {
        if ((m.stats[field] || 0) > (best?.stats[field] || 0)) best = m;
      }
      if (best && best.stats[field] > 0) {
        awards.push({
          title,
          icon,
          playerName: best.name,
          avatar: best.avatar,
          color: best.color,
          desc: descFn(best.stats[field]),
        });
      }
    };
    pickTop('knockouts', '铁头战神', '🥊', n => `相扑台上累计撞飞 ${n} 名对手`);
    pickTop('bombPasses', '金牌甩锅王', '💣', n => `成功甩出烫手炸弹 ${n} 次`);
    pickTop('goals', '乱斗金靴', '⚽', n => `混乱足球赛狂进 ${n} 球`);
    pickTop('slips', '香蕉皮受害王', '🍌', n => `惨遭香蕉皮滑倒 ${n} 次，节目效果拉满`);
    pickTop('coins', '财迷跳跃家', '🪙', n => `滚木扫荡中顺手狂捞 ${n} 枚金币`);
    pickTop('hurdlesCleared', '跨栏飞人', '🏃', n => `完美飞跃 ${n} 个跨栏`);
    return awards.slice(0, 4);
  }

  getLobbySnapshot() {
    return {
      id: this.id,
      phase: this.phase,
      ownerId: this.getOwnerId(),
      eventQueue: [...this.eventQueue],
      eventIndex: this.eventIndex,
      members: this.members.map(m => ({
        id: m.id,
        name: m.name,
        avatar: m.avatar,
        color: m.color,
        isBot: m.isBot,
        ready: m.ready,
        connected: m.connected,
        totalScore: m.totalScore,
      })),
      standings: this.phase === 'podium' ? this.getStandings() : undefined,
      awards: this.phase === 'podium' ? this.computeFunAwards() : undefined,
      lastEventRankings: this.phase === 'event_result' ? this.lastEventRankings : undefined,
    };
  }

  broadcastLobby() {
    this.onBroadcast({ type: 'lobby', room: this.getLobbySnapshot() });
  }

  _broadcastSnapshot() {
    if (!this.eventState) return;
    this.onBroadcast({
      type: 'snapshot',
      tick: this.tick,
      phase: this.phase,
      eventId: this.eventState.eventId,
      eventIndex: this.eventIndex,
      totalEvents: this.eventQueue.length,
      countdown: Math.ceil(this.countdown),
      state: serializeEventState(this.eventState),
      fx: this.eventState.fx || [],
    });
    this.eventState.fx = [];
  }
}
