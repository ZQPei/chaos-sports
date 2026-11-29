import {
  AVATARS,
  COLORS,
  EMOTES,
  EVENT_MAP,
  EVENTS,
  MAX_PLAYERS,
  MIN_PLAYERS,
  PRESET_MODES,
  TICK_DT,
  TICK_RATE,
  getAvatarMeta,
  getColorMeta,
} from './engine/constants.mjs';
import { ChaosRoom, normalizeRoomCode } from './engine/room.mjs';
import { ArenaRenderer } from './renderer.mjs';
import { isSoundEnabled, playSfx, setSoundEnabled } from './audio.mjs';
import { generateQrSvg } from './qr.mjs';

const appEl = document.querySelector('#app');
const modalEl = document.querySelector('#modal');
const toastEl = document.querySelector('#toast');
const pingPill = document.querySelector('#ping-pill');
const topbarRoomBtn = document.querySelector('#topbar-room-btn');
const soundBtn = document.querySelector('#sound-btn');
const rulesBtn = document.querySelector('#rules-btn');
const themeBtn = document.querySelector('#theme-btn');
const brandHomeBtn = document.querySelector('#brand-home');

const ROOM_SERVER = document.querySelector('meta[name="room-server"]')?.content?.trim() || '';
const NICK_KEY = 'chaos-sports.nickname';
const AVATAR_KEY = 'chaos-sports.avatar';
const COLOR_KEY = 'chaos-sports.color';
const THEME_KEY = 'play-hub-theme';
const ROOM_CODE_RE = /^[A-HJ-NP-Z2-9]{6}$/;

const esc = s =>
  String(s ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[ch]);

function loadPref(key, fallback) {
  try { return localStorage.getItem(key) || fallback; } catch { return fallback; }
}
function savePref(key, val) {
  try { localStorage.setItem(key, val); } catch {}
}

let toastTimer = null;
function showToast(text, isError = false) {
  clearTimeout(toastTimer);
  toastEl.textContent = text;
  toastEl.classList.toggle('error', isError);
  toastEl.hidden = false;
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, isError ? 3400 : 2200);
}

const state = {
  screen: 'home', // 'home' | 'lobby' | 'arena' | 'event_result' | 'podium'
  mode: 'online', // 'online' | 'local'
  onlineAvailable: null,
  lanUrl: '',
  nickname: loadPref(NICK_KEY, ''),
  avatar: loadPref(AVATAR_KEY, AVATARS[0].id),
  color: loadPref(COLOR_KEY, COLORS[0].id),
  joinCode: '',
  room: null,
  you: null,
  token: '',
  ws: null,
  localRoom: null,
  localTickTimer: null,
  pingTimer: null,
  pingMs: null,
  latestSnap: null,
  lastResult: null,
  podiumData: null,
  renderer: null,
  rafId: null,
  inputTimer: null,
  busy: false,
};

// Live input state
const keys = new Set();
const touchInput = { dx: 0, dy: 0, jump: false, dash: false };
let edgeJump = false;
let edgeDash = false;
let lastSentPayload = '';

function apiBase() {
  return ROOM_SERVER ? ROOM_SERVER.replace(/\/$/, '') : '';
}

function wsUrlForRoom(code, create = false) {
  const base = ROOM_SERVER
    ? new URL(ROOM_SERVER)
    : new URL(window.location.href);
  const proto = base.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${base.host}/ws/rooms/${code}${create ? '?create=1' : ''}`;
}

function inviteUrlForRoom(code) {
  const isLocalHost = ['localhost', '127.0.0.1'].includes(window.location.hostname);
  if (isLocalHost && state.lanUrl) {
    const u = new URL(state.lanUrl);
    u.searchParams.set('room', code);
    return u.href;
  }
  const u = new URL(window.location.href);
  u.search = '';
  u.hash = '';
  u.searchParams.set('room', code);
  return u.href;
}

async function checkServerHealth() {
  try {
    const res = await fetch(`${apiBase()}/api/health`, { cache: 'no-store' });
    if (!res.ok) throw new Error('offline');
    const data = await res.json();
    state.onlineAvailable = Boolean(data.online);
    state.lanUrl = data.lanUrl || '';
  } catch {
    state.onlineAvailable = false;
  }
  if (state.screen === 'home') render();
}

function updateTopbar() {
  const hasRoom = Boolean(state.room);
  topbarRoomBtn.hidden = !hasRoom;
  if (hasRoom) {
    topbarRoomBtn.textContent = state.mode === 'local'
      ? '单人派对中'
      : `房间 ${state.room.id} (${state.room.members.length}/${MAX_PLAYERS})`;
  }
  pingPill.hidden = !(state.mode === 'online' && state.ws && state.ws.readyState === WebSocket.OPEN);
  if (state.pingMs !== null) {
    pingPill.textContent = `${state.pingMs} ms`;
  }
}

function sendMsg(msg) {
  if (state.mode === 'local' && state.localRoom) {
    handleLocalCommand(msg);
    return;
  }
  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify(msg));
  }
}

function handleLocalCommand(msg) {
  const r = state.localRoom;
  const me = state.you;
  if (!r || !me) return;
  let res;
  if (msg.type === 'profile') r.updateProfile(me, msg);
  else if (msg.type === 'ready') r.setReady(me, msg.ready);
  else if (msg.type === 'add_bot') res = r.addBot(me);
  else if (msg.type === 'remove_member') res = r.removeMember(me, msg.memberId);
  else if (msg.type === 'config') res = r.updateConfig(me, msg);
  else if (msg.type === 'start') res = r.startTournament(me);
  else if (msg.type === 'next_event') res = r.nextEvent(me);
  else if (msg.type === 'back_lobby') res = r.backToLobby(me);
  else if (msg.type === 'input') r.handleInput(me, msg);
  else if (msg.type === 'emote') r.handleEmote(me, msg.emoji);
  if (res?.error) showToast(res.error, true);
}

function stopGameLoops() {
  if (state.rafId) {
    cancelAnimationFrame(state.rafId);
    state.rafId = null;
  }
  if (state.inputTimer) {
    clearInterval(state.inputTimer);
    state.inputTimer = null;
  }
}

function cleanupConnection() {
  stopGameLoops();
  if (state.pingTimer) {
    clearInterval(state.pingTimer);
    state.pingTimer = null;
  }
  if (state.localTickTimer) {
    clearInterval(state.localTickTimer);
    state.localTickTimer = null;
  }
  if (state.ws) {
    try { state.ws.onclose = null; state.ws.close(1000, 'Leave'); } catch {}
    state.ws = null;
  }
  state.localRoom = null;
  state.room = null;
  state.you = null;
  state.latestSnap = null;
  state.lastResult = null;
  state.podiumData = null;
  state.renderer = null;
  state.pingMs = null;
  updateTopbar();
}

function handleServerMessage(msg) {
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'pong') {
    state.pingMs = Math.max(1, Math.round(performance.now() - msg.t));
    updateTopbar();
    return;
  }
  if (msg.type === 'error') {
    showToast(msg.message || '操作失败', true);
    state.busy = false;
    return;
  }
  if (msg.type === 'welcome') {
    state.you = msg.you;
    state.token = msg.token || '';
    state.room = msg.room;
    state.busy = false;
    if (state.mode === 'online' && state.room?.id && state.token) {
      savePref(`chaos-sports.token.${state.room.id}`, state.token);
      const u = new URL(window.location.href);
      u.searchParams.set('room', state.room.id);
      window.history.replaceState({}, '', u.href);
    }
    syncScreenFromPhase(msg.room.phase);
    updateTopbar();
    return;
  }
  if (msg.type === 'lobby') {
    state.room = msg.room;
    updateTopbar();
    if (msg.room.phase === 'lobby' && state.screen !== 'lobby') {
      stopGameLoops();
      state.screen = 'lobby';
      render();
    } else if (state.screen === 'lobby') {
      render();
    }
    return;
  }
  if (msg.type === 'emote') {
    state.renderer?.pushEmote(msg.playerId, msg.emoji);
    return;
  }
  if (msg.type === 'snapshot') {
    state.latestSnap = msg;
    if (state.screen !== 'arena') {
      state.screen = 'arena';
      render();
    }
    if (state.renderer) {
      state.renderer.setMyPlayerId(state.you);
      state.renderer.pushSnapshot(msg);
    }
    updateArenaHud(msg);
    return;
  }
  if (msg.type === 'event_result') {
    stopGameLoops();
    state.lastResult = msg;
    state.screen = 'event_result';
    playSfx('finish');
    render();
    return;
  }
  if (msg.type === 'podium') {
    stopGameLoops();
    state.podiumData = msg;
    state.screen = 'podium';
    playSfx('podium');
    render();
  }
}

function syncScreenFromPhase(phase) {
  if (phase === 'lobby') {
    stopGameLoops();
    state.screen = 'lobby';
    render();
  } else if (phase === 'countdown' || phase === 'playing') {
    state.screen = 'arena';
    render();
  } else if (phase === 'event_result') {
    state.screen = 'event_result';
    render();
  } else if (phase === 'podium') {
    state.screen = 'podium';
    render();
  }
}

function connectOnlineRoom(code, create = false) {
  const name = state.nickname.trim() || getAvatarMeta(state.avatar).name;
  savePref(NICK_KEY, name);
  savePref(AVATAR_KEY, state.avatar);
  savePref(COLOR_KEY, state.color);
  state.nickname = name;

  cleanupConnection();
  state.mode = 'online';
  state.busy = true;

  const savedToken = loadPref(`chaos-sports.token.${code}`, '');
  const ws = new WebSocket(wsUrlForRoom(code, create));
  state.ws = ws;

  ws.onopen = () => {
    ws.send(JSON.stringify({
      type: 'join',
      name,
      avatar: state.avatar,
      color: state.color,
      token: savedToken,
    }));
    state.pingTimer = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'ping', t: performance.now() }));
      }
    }, 3000);
    updateTopbar();
  };

  ws.onmessage = ev => {
    try {
      handleServerMessage(JSON.parse(ev.data));
    } catch {}
  };

  ws.onerror = () => {
    state.busy = false;
  };

  ws.onclose = () => {
    const wasInRoom = Boolean(state.room);
    if (state.ws === ws) {
      cleanupConnection();
      state.screen = 'home';
      render();
      showToast(wasInRoom ? '已与联机房间断开连接。' : '无法连接到该房间，请检查房间码或服务状态。', true);
    }
  };
}

async function createOnlineRoom() {
  if (state.busy) return;
  state.busy = true;
  try {
    const res = await fetch(`${apiBase()}/api/rooms`, { method: 'POST' });
    const data = await res.json();
    if (!res.ok || !data.code) throw new Error(data.error || '创建房间失败');
    connectOnlineRoom(data.code, true);
  } catch (err) {
    state.busy = false;
    showToast(err.message || '联机服务暂不可用，可先玩单人 AI 派对！', true);
  }
}

function startLocalParty() {
  const name = state.nickname.trim() || getAvatarMeta(state.avatar).name;
  savePref(NICK_KEY, name);
  savePref(AVATAR_KEY, state.avatar);
  savePref(COLOR_KEY, state.color);
  state.nickname = name;

  cleanupConnection();
  state.mode = 'local';

  const room = new ChaosRoom('LOCAL', {
    onBroadcast: msg => handleServerMessage(msg),
  });
  state.localRoom = room;

  const joined = room.joinHuman({ name, avatar: state.avatar, color: state.color });
  state.you = joined.member.id;
  // Pre-fill 5 fun AI bots for instant chaos!
  for (let i = 0; i < 5; i++) room.addBot(state.you);

  state.room = room.getLobbySnapshot();
  state.screen = 'lobby';
  updateTopbar();
  render();

  state.localTickTimer = setInterval(() => {
    if (room.isActive()) room.step(TICK_DT);
  }, Math.round(1000 / TICK_RATE));
}

// =========================================================
// Input Handling (Keyboard + Touch Joystick)
// =========================================================
function computeMoveVector() {
  let dx = touchInput.dx;
  let dy = touchInput.dy;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) dx -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) dx += 1;
  if (keys.has('KeyW') || keys.has('ArrowUp')) dy -= 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) dy += 1;
  const len = Math.hypot(dx, dy);
  if (len > 1) { dx /= len; dy /= len; }
  return { dx: Math.round(dx * 100) / 100, dy: Math.round(dy * 100) / 100 };
}

function startArenaLoops() {
  stopGameLoops();
  lastSentPayload = '';

  const loop = () => {
    state.renderer?.render();
    state.rafId = requestAnimationFrame(loop);
  };
  state.rafId = requestAnimationFrame(loop);

  state.inputTimer = setInterval(() => {
    if (state.screen !== 'arena') return;
    const { dx, dy } = computeMoveVector();
    const jump = edgeJump || touchInput.jump;
    const dash = edgeDash || touchInput.dash;
    edgeJump = false;
    edgeDash = false;

    const payload = `${dx},${dy},${jump ? 1 : 0},${dash ? 1 : 0}`;
    if (payload !== lastSentPayload || dx !== 0 || dy !== 0 || jump || dash) {
      lastSentPayload = payload;
      sendMsg({ type: 'input', dx, dy, jump, dash, item: dash });
    }
  }, Math.round(1000 / TICK_RATE));
}

window.addEventListener('keydown', e => {
  if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
  if (state.screen !== 'arena') return;

  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
    e.preventDefault();
  }
  if (!keys.has(e.code)) {
    if (e.code === 'Space') edgeJump = true;
    if (['ShiftLeft', 'ShiftRight', 'KeyJ', 'KeyK', 'KeyE'].includes(e.code)) edgeDash = true;
    const digit = /^Digit([1-6])$/.exec(e.code);
    if (digit) {
      const emoji = EMOTES[Number(digit[1]) - 1];
      if (emoji) sendMsg({ type: 'emote', emoji });
    }
  }
  keys.add(e.code);
});

window.addEventListener('keyup', e => {
  keys.delete(e.code);
});

window.addEventListener('blur', () => {
  keys.clear();
  touchInput.dx = 0;
  touchInput.dy = 0;
  touchInput.jump = false;
  touchInput.dash = false;
});

// =========================================================
// UI Rendering
// =========================================================
function render() {
  if (state.screen === 'home') renderHome();
  else if (state.screen === 'lobby') renderLobby();
  else if (state.screen === 'arena') renderArenaShell();
  else if (state.screen === 'event_result') renderEventResult();
  else if (state.screen === 'podium') renderPodium();
}

function renderHome() {
  const avHtml = AVATARS.map(a => `
    <button type="button" class="avatar-chip ${state.avatar === a.id ? 'active' : ''}" data-pick-avatar="${a.id}">
      <span>${a.emoji}</span>
      <small>${a.name}</small>
    </button>
  `).join('');

  const colorHtml = COLORS.map(c => `
    <button type="button" class="color-dot ${state.color === c.id ? 'active' : ''}"
      style="background:${c.hex}" title="${c.name}" data-pick-color="${c.id}"></button>
  `).join('');

  const onlineStatusHtml = state.onlineAvailable === true
    ? `<div class="status-banner">🟢 联机大厅已就绪！支持 2–8 人实时 WebSocket 同场胡闹，好友扫码秒进房。</div>`
    : state.onlineAvailable === false
      ? `<div class="status-banner warn">🟠 未检测到联机服务（可运行 <code>node server.mjs</code> 开启联机），现在也能直接玩「单人 AI 派对赛」！</div>`
      : `<div class="status-banner">⏳ 正在检测联机服务器状态…</div>`;

  const eventsPreview = EVENTS.map(ev => `
    <div class="event-mini">
      <div class="event-mini-head">
        <span style="font-size:20px">${ev.icon}</span>
        <span>${ev.name}</span>
      </div>
      <p>${ev.tagline}</p>
    </div>
  `).join('');

  appEl.innerHTML = `
    <section class="hero">
      <span class="hero-badge">🎪 2–8 人实时联机 · 5 大爆笑项目 · PC & 手机同玩</span>
      <h1>胡闹运动会 · Chaos Sports</h1>
      <p>叫上好友或拉满 AI 损友！在跨栏赛里狂扔香蕉皮、把对手怼下摇晃浮台、甩出烫手炸弹、抢爆金球、跳过高速滚木——笑到腹肌抽筋的全能派对运动会！</p>
    </section>

    <div class="home-grid">
      <section class="card">
        <h2 class="section-title">🪪 打造你的运动小将</h2>
        <label class="picker-label" for="nick-input">运动员昵称</label>
        <input id="nick-input" class="input" maxlength="12" placeholder="输入昵称（如：铁头小王）" value="${esc(state.nickname)}">

        <span class="picker-label">选择吉祥物头像</span>
        <div class="avatar-grid">${avHtml}</div>

        <span class="picker-label">选择队服颜色</span>
        <div class="color-row">${colorHtml}</div>
      </section>

      <section class="card">
        <h2 class="section-title">🌐 多人实时联机</h2>
        <button type="button" class="btn btn-primary" id="btn-create-room" style="width:100%" ${state.onlineAvailable === false ? 'disabled' : ''}>
          🏟️ 创建联机房间（邀好友 / 加 AI）
        </button>

        <div class="divider">或输入 6 位房间码加入</div>

        <form id="join-form" class="join-row">
          <input id="join-code-input" class="input input-code" maxlength="6" placeholder="6位房间码" value="${esc(state.joinCode)}">
          <button type="submit" class="btn btn-secondary" ${state.onlineAvailable === false ? 'disabled' : ''}>加入房间</button>
        </form>

        ${onlineStatusHtml}

        <div class="divider">一个人也想嗨？</div>
        <button type="button" class="btn btn-ghost" id="btn-local-party" style="width:100%">
          🤖 单人秒开 AI 胡闹派对（6 人混战）
        </button>
      </section>
    </div>

    <section class="events-strip">${eventsPreview}</section>
  `;

  appEl.querySelector('#nick-input')?.addEventListener('input', e => {
    state.nickname = e.target.value;
    savePref(NICK_KEY, state.nickname);
  });

  appEl.querySelectorAll('[data-pick-avatar]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.avatar = btn.dataset.pickAvatar;
      savePref(AVATAR_KEY, state.avatar);
      renderHome();
    });
  });

  appEl.querySelectorAll('[data-pick-color]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.color = btn.dataset.pickColor;
      savePref(COLOR_KEY, state.color);
      renderHome();
    });
  });

  appEl.querySelector('#btn-create-room')?.addEventListener('click', () => createOnlineRoom());
  appEl.querySelector('#btn-local-party')?.addEventListener('click', () => startLocalParty());

  appEl.querySelector('#join-form')?.addEventListener('submit', e => {
    e.preventDefault();
    const raw = appEl.querySelector('#join-code-input')?.value || '';
    const code = normalizeRoomCode(raw);
    state.joinCode = code;
    if (!ROOM_CODE_RE.test(code)) {
      showToast('请输入正确的 6 位房间码。', true);
      return;
    }
    connectOnlineRoom(code, false);
  });
}

function renderLobby() {
  const room = state.room;
  if (!room) return;
  const isOwner = room.ownerId === state.you;
  const me = room.members.find(m => m.id === state.you);
  const canStart = room.members.length >= MIN_PLAYERS && room.eventQueue.length > 0;

  const inviteUrl = state.mode === 'online' ? inviteUrlForRoom(room.id) : '';
  const qrSvg = inviteUrl ? generateQrSvg(inviteUrl) : '';

  const membersHtml = room.members.map(m => {
    const av = getAvatarMeta(m.avatar);
    const col = getColorMeta(m.color);
    const isMe = m.id === state.you;
    return `
      <div class="member-card ${isMe ? 'is-me' : ''}">
        <div class="member-left">
          <div class="member-avatar" style="background:${col.hex}">${av.emoji}</div>
          <div style="min-width:0">
            <div class="member-name">${esc(m.name)} ${isMe ? '(你)' : ''}</div>
            <div class="member-tags">
              ${m.id === room.ownerId ? '<span class="tag owner">👑 房主</span>' : ''}
              ${m.isBot ? '<span class="tag bot">🤖 AI</span>' : m.ready ? '<span class="tag ready">✓ 已准备</span>' : '<span class="tag">等待中</span>'}
            </div>
          </div>
        </div>
        ${isOwner && !isMe ? `<button type="button" class="btn btn-danger btn-sm" data-remove-member="${m.id}">移除</button>` : ''}
      </div>
    `;
  }).join('');

  const presetsHtml = PRESET_MODES.map(pr => `
    <button type="button" class="btn btn-ghost btn-sm" data-preset="${pr.id}" ${isOwner ? '' : 'disabled'}>${pr.label}</button>
  `).join('');

  const eventChecksHtml = EVENTS.map(ev => {
    const idx = room.eventQueue.indexOf(ev.id);
    const selected = idx >= 0;
    return `
      <div class="event-check ${selected ? 'selected' : ''} ${isOwner ? '' : 'readonly'}" data-toggle-event="${ev.id}">
        <div style="display:flex;align-items:center;gap:10px">
          <span style="font-size:20px">${ev.icon}</span>
          <div>
            <div style="font-weight:800;font-size:14px">${ev.name}</div>
            <div style="font-size:12px;color:var(--muted)">${ev.tagline}</div>
          </div>
        </div>
        <span class="tag ${selected ? 'ready' : ''}">${selected ? `第 ${idx + 1} 项` : '未选'}</span>
      </div>
    `;
  }).join('');

  const quickAvatars = AVATARS.map(a => `
    <button type="button" class="pill-btn" data-lobby-avatar="${a.id}" style="${me?.avatar === a.id ? 'border-color:var(--accent-2);background:rgba(255,209,102,0.2)' : ''}">${a.emoji}</button>
  `).join('');

  const quickColors = COLORS.map(c => `
    <button type="button" class="color-dot ${me?.color === c.id ? 'active' : ''}" style="background:${c.hex};width:26px;height:26px" data-lobby-color="${c.id}"></button>
  `).join('');

  appEl.innerHTML = `
    <section class="card room-banner">
      <div>
        <div style="font-size:12px;color:var(--muted);font-weight:700">${state.mode === 'online' ? '联机房间号（发给好友即可同场竞技）' : '单人离线派对模式'}</div>
        <div class="room-code-big">${state.mode === 'online' ? esc(room.id) : 'LOCAL PARTY'}</div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        ${state.mode === 'online' ? '<button type="button" class="btn btn-secondary btn-sm" id="btn-copy-link">📋 复制邀请链接</button>' : ''}
        <button type="button" class="btn btn-ghost btn-sm" id="btn-leave-room">退出房间</button>
      </div>
    </section>

    <div class="lobby-grid">
      <section class="card">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px;flex-wrap:wrap">
          <h2 class="section-title" style="margin:0">👥 参赛选手 (${room.members.length}/${MAX_PLAYERS})</h2>
          ${isOwner ? `<button type="button" class="btn btn-ghost btn-sm" id="btn-add-bot" ${room.members.length >= MAX_PLAYERS ? 'disabled' : ''}>+ 添加 AI 选手</button>` : ''}
        </div>

        <div class="members-grid">${membersHtml}</div>

        <div style="margin-top:16px;padding-top:14px;border-top:1px solid var(--border)">
          <div style="font-size:12px;font-weight:700;color:var(--muted);margin-bottom:8px">快速换装：</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">${quickAvatars}</div>
          <div class="color-row">${quickColors}</div>
        </div>

        ${state.mode === 'online' ? `
          <div class="qr-box" style="margin-top:16px">
            <div class="qr-svg">${qrSvg}</div>
            <div style="min-width:0">
              <div style="font-weight:800;font-size:14px;margin-bottom:4px">📱 手机扫码一键加入</div>
              <div style="font-size:12px;color:var(--muted);word-break:break-all;line-height:1.45">${esc(inviteUrl)}</div>
              <div style="font-size:11px;color:var(--accent-3);margin-top:4px">支持同一 Wi‑Fi 局域网或公网直连，手机自带摇杆！</div>
            </div>
          </div>
        ` : ''}
      </section>

      <section class="card">
        <h2 class="section-title">📋 运动会赛程（已选 ${room.eventQueue.length} 项）</h2>
        ${isOwner ? `<div class="preset-row">${presetsHtml}</div>` : '<p style="margin:0 0 10px;font-size:13px;color:var(--muted)">等待房主配置赛程并发令开赛…</p>'}
        <div class="event-check-list">${eventChecksHtml}</div>

        <div style="margin-top:18px;display:flex;gap:10px;flex-wrap:wrap">
          ${isOwner ? `
            <button type="button" class="btn btn-primary" id="btn-start-game" style="flex:1" ${canStart ? '' : 'disabled'}>
              🚀 鸣枪开赛！（${room.members.length} 人）
            </button>
          ` : `
            <button type="button" class="btn ${me?.ready ? 'btn-ghost' : 'btn-secondary'}" id="btn-toggle-ready" style="flex:1">
              ${me?.ready ? '取消准备' : '✋ 我准备好啦！'}
            </button>
          `}
        </div>
        ${isOwner && room.members.length < MIN_PLAYERS ? `<p style="margin:8px 0 0;font-size:12px;color:var(--accent-2)">提示：至少需要 2 名选手，可邀请好友或点「+ 添加 AI 选手」！</p>` : ''}
      </section>
    </div>
  `;

  appEl.querySelector('#btn-copy-link')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      showToast('邀请链接已复制，快发给好友一起胡闹吧！');
    } catch {
      showToast(`房间码：${room.id}`);
    }
  });

  appEl.querySelector('#btn-leave-room')?.addEventListener('click', () => {
    if (state.mode === 'online') sendMsg({ type: 'leave' });
    cleanupConnection();
    state.screen = 'home';
    const u = new URL(window.location.href);
    u.searchParams.delete('room');
    window.history.replaceState({}, '', u.href);
    render();
  });

  appEl.querySelector('#btn-add-bot')?.addEventListener('click', () => sendMsg({ type: 'add_bot' }));
  appEl.querySelector('#btn-start-game')?.addEventListener('click', () => sendMsg({ type: 'start' }));
  appEl.querySelector('#btn-toggle-ready')?.addEventListener('click', () => {
    sendMsg({ type: 'ready', ready: !me?.ready });
  });

  appEl.querySelectorAll('[data-remove-member]').forEach(btn => {
    btn.addEventListener('click', () => sendMsg({ type: 'remove_member', memberId: btn.dataset.removeMember }));
  });

  appEl.querySelectorAll('[data-lobby-avatar]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.avatar = btn.dataset.lobbyAvatar;
      savePref(AVATAR_KEY, state.avatar);
      sendMsg({ type: 'profile', avatar: state.avatar, color: state.color });
    });
  });

  appEl.querySelectorAll('[data-lobby-color]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.color = btn.dataset.lobbyColor;
      savePref(COLOR_KEY, state.color);
      sendMsg({ type: 'profile', avatar: state.avatar, color: state.color });
    });
  });

  if (isOwner) {
    appEl.querySelectorAll('[data-preset]').forEach(btn => {
      btn.addEventListener('click', () => {
        const preset = PRESET_MODES.find(p => p.id === btn.dataset.preset);
        if (preset) sendMsg({ type: 'config', eventIds: preset.eventIds });
      });
    });

    appEl.querySelectorAll('[data-toggle-event]').forEach(el => {
      el.addEventListener('click', () => {
        const id = el.dataset.toggleEvent;
        const curr = [...room.eventQueue];
        const idx = curr.indexOf(id);
        if (idx >= 0) {
          if (curr.length <= 1) {
            showToast('至少保留 1 个运动项目！', true);
            return;
          }
          curr.splice(idx, 1);
        } else {
          curr.push(id);
        }
        sendMsg({ type: 'config', eventIds: curr });
      });
    });
  }
}

function renderArenaShell() {
  const snap = state.latestSnap;
  const eventId = snap?.eventId || state.room?.eventQueue?.[state.room?.eventIndex || 0] || 'hurdle_dash';
  const meta = EVENT_MAP[eventId] || EVENTS[0];

  const emotesHtml = EMOTES.map((em, i) => `
    <button type="button" class="emote-btn" data-emote="${em}" title="按 ${i + 1} 发送 ${em}">${em}</button>
  `).join('');

  appEl.innerHTML = `
    <div class="arena-top">
      <div class="event-pill">
        <span>${meta.icon}</span>
        <span id="hud-event-title">${meta.name}</span>
        <span id="hud-event-progress" style="color:var(--muted);font-size:12px"></span>
      </div>
      <div style="display:flex;align-items:center;gap:10px">
        <span id="hud-tip" style="font-size:13px;color:var(--muted);font-weight:700">${meta.tips}</span>
        <div class="timer-pill" id="hud-timer">--.-s</div>
      </div>
    </div>

    <div class="arena-shell">
      <div>
        <div class="canvas-wrap">
          <canvas id="arena-canvas" class="arena-canvas" width="${meta.viewportWidth}" height="${meta.viewportHeight}"></canvas>
        </div>

        <div class="arena-bar">
          <div style="font-size:13px;color:var(--muted);font-weight:700" id="hud-controls">🎮 ${meta.controls}</div>
          <div class="emote-bar">${emotesHtml}</div>
        </div>

        <div class="touch-controls" id="touch-controls">
          <div class="joy-base" id="joy-base">
            <div class="joy-knob" id="joy-knob"></div>
          </div>
          <div class="action-pads">
            <button type="button" class="touch-action-btn touch-jump" id="touch-jump">跳 / 撞</button>
            <button type="button" class="touch-action-btn touch-dash" id="touch-dash">冲刺/道具</button>
          </div>
        </div>
      </div>

      <aside class="card side-board">
        <h3 class="section-title" style="margin:0;font-size:15px">📊 实时赛况</h3>
        <div id="hud-live-list" style="display:grid;gap:6px"></div>
      </aside>
    </div>
  `;

  const canvas = appEl.querySelector('#arena-canvas');
  state.renderer = new ArenaRenderer(canvas);
  state.renderer.setMyPlayerId(state.you);
  if (snap) state.renderer.pushSnapshot(snap);

  appEl.querySelectorAll('[data-emote]').forEach(btn => {
    btn.addEventListener('click', () => sendMsg({ type: 'emote', emoji: btn.dataset.emote }));
  });

  bindTouchControls();
  startArenaLoops();
  if (snap) updateArenaHud(snap);
}

function bindTouchControls() {
  const base = appEl.querySelector('#joy-base');
  const knob = appEl.querySelector('#joy-knob');
  const jumpBtn = appEl.querySelector('#touch-jump');
  const dashBtn = appEl.querySelector('#touch-dash');
  if (!base || !knob) return;

  let activePtr = null;
  const maxR = 42;

  const updateJoy = (clientX, clientY) => {
    const rect = base.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const d = Math.hypot(dx, dy);
    if (d > maxR) {
      dx = (dx / d) * maxR;
      dy = (dy / d) * maxR;
    }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    touchInput.dx = dx / maxR;
    touchInput.dy = dy / maxR;
  };

  base.addEventListener('pointerdown', e => {
    e.preventDefault();
    activePtr = e.pointerId;
    base.setPointerCapture(e.pointerId);
    updateJoy(e.clientX, e.clientY);
  });
  base.addEventListener('pointermove', e => {
    if (e.pointerId !== activePtr) return;
    e.preventDefault();
    updateJoy(e.clientX, e.clientY);
  });
  const resetJoy = e => {
    if (e.pointerId !== activePtr) return;
    activePtr = null;
    knob.style.transform = 'translate(0px, 0px)';
    touchInput.dx = 0;
    touchInput.dy = 0;
  };
  base.addEventListener('pointerup', resetJoy);
  base.addEventListener('pointercancel', resetJoy);

  jumpBtn?.addEventListener('pointerdown', e => {
    e.preventDefault();
    edgeJump = true;
    touchInput.jump = true;
  });
  jumpBtn?.addEventListener('pointerup', () => { touchInput.jump = false; });
  jumpBtn?.addEventListener('pointercancel', () => { touchInput.jump = false; });

  dashBtn?.addEventListener('pointerdown', e => {
    e.preventDefault();
    edgeDash = true;
    touchInput.dash = true;
  });
  dashBtn?.addEventListener('pointerup', () => { touchInput.dash = false; });
  dashBtn?.addEventListener('pointercancel', () => { touchInput.dash = false; });
}

function updateArenaHud(snap) {
  const st = snap.state;
  if (!st) return;
  const meta = EVENT_MAP[snap.eventId];
  const titleEl = appEl.querySelector('#hud-event-title');
  const progEl = appEl.querySelector('#hud-event-progress');
  const timerEl = appEl.querySelector('#hud-timer');
  const tipEl = appEl.querySelector('#hud-tip');
  const ctrlEl = appEl.querySelector('#hud-controls');
  const listEl = appEl.querySelector('#hud-live-list');

  if (titleEl && meta) titleEl.textContent = meta.name;
  if (progEl) progEl.textContent = `第 ${snap.eventIndex + 1} / ${snap.totalEvents} 项`;
  if (timerEl) timerEl.textContent = `${st.timeLeft.toFixed(1)}s`;
  if (tipEl && meta) tipEl.textContent = meta.tips;
  if (ctrlEl && meta) ctrlEl.textContent = `🎮 ${meta.controls}`;

  if (listEl) {
    const sorted = [...st.players].sort((a, b) => {
      if (st.eventId === 'hurdle_dash') return b.x - a.x;
      if (st.eventId === 'chaos_soccer') return b.sc - a.sc;
      if (a.al !== b.al) return b.al - a.al;
      return b.sc - a.sc;
    });

    listEl.innerHTML = sorted.map((p, idx) => {
      const av = getAvatarMeta(p.avatar);
      const isMe = p.id === state.you;
      let val = '';
      if (st.eventId === 'hurdle_dash') val = p.fin ? '🏁 冲线' : `${p.sc}%`;
      else if (st.eventId === 'wobbly_sumo') val = p.al ? `击落 ${p.sc}` : '💦 落水';
      else if (st.eventId === 'bomb_tag') val = !p.al ? '💥 淘汰' : p.bm ? '💣 持弹!' : '存活';
      else if (st.eventId === 'chaos_soccer') val = `${p.sc} 分`;
      else if (st.eventId === 'sweeper_wipeout') val = p.al ? `${p.sc} 分` : '掉台';

      return `
        <div class="live-row ${!p.al ? 'dead' : ''} ${isMe ? 'me' : ''}">
          <span style="display:flex;align-items:center;gap:6px;min-width:0">
            <span style="color:var(--muted);width:16px">${idx + 1}</span>
            <span>${av.emoji}</span>
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(p.name)}</span>
          </span>
          <span style="flex-shrink:0;color:var(--accent-2)">${val}</span>
        </div>
      `;
    }).join('');
  }
}

function renderEventResult() {
  const res = state.lastResult;
  if (!res) return;
  const meta = EVENT_MAP[res.eventId] || EVENTS[0];
  const nextMeta = res.nextEventId ? EVENT_MAP[res.nextEventId] : null;
  const isOwner = state.room?.ownerId === state.you;
  const medals = ['🥇', '🥈', '🥉'];

  const rowsHtml = res.rankings.map(r => {
    const av = getAvatarMeta(r.avatar);
    const col = getColorMeta(r.color);
    return `
      <div class="result-row ${r.rank === 1 ? 'rank-1' : ''}">
        <div class="rank-badge">${medals[r.rank - 1] || `#${r.rank}`}</div>
        <div class="member-avatar" style="background:${col.hex};width:40px;height:40px;font-size:20px">${av.emoji}</div>
        <div>
          <div style="font-weight:800">${esc(r.name)} ${r.id === state.you ? '<span class="tag owner">你</span>' : ''}</div>
          <div style="font-size:12px;color:var(--muted)">${esc(r.detail)}</div>
        </div>
        <div class="pts-pill">+${r.points} 分</div>
      </div>
    `;
  }).join('');

  const standingsHtml = (res.standings || []).map(s => `
    <div class="live-row ${s.id === state.you ? 'me' : ''}">
      <span>#${s.rank} ${getAvatarMeta(s.avatar).emoji} ${esc(s.name)}</span>
      <span style="color:var(--accent-2)">${s.totalScore} 分</span>
    </div>
  `).join('');

  appEl.innerHTML = `
    <div class="lobby-grid">
      <section class="card">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
          <h2 class="section-title" style="margin:0">${meta.icon} ${meta.name} · 成绩揭晓！</h2>
          <span class="tag ready">第 ${res.eventIndex + 1} / ${res.totalEvents} 项</span>
        </div>
        <div class="result-list">${rowsHtml}</div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-top:14px">
          <span style="font-size:13px;color:var(--muted)">
            ${res.isFinal ? '🏆 即将进入总冠军颁奖领奖台…' : `⏭️ 下一项：${nextMeta?.icon || ''} ${nextMeta?.name || ''}（约 6 秒后自动开始）`}
          </span>
          ${isOwner ? `<button type="button" class="btn btn-primary btn-sm" id="btn-next-event">${res.isFinal ? '立即颁奖 🏆' : '立刻开下一项 →'}</button>` : ''}
        </div>
      </section>

      <section class="card">
        <h3 class="section-title">🏅 当前总积分榜</h3>
        <div style="display:grid;gap:7px">${standingsHtml}</div>
      </section>
    </div>
  `;

  appEl.querySelector('#btn-next-event')?.addEventListener('click', () => sendMsg({ type: 'next_event' }));
}

function renderPodium() {
  const data = state.podiumData || {
    standings: state.room?.standings || [],
    awards: state.room?.awards || [],
  };
  const standings = data.standings || [];
  const isOwner = state.room?.ownerId === state.you;

  // Arrange top 3 as [2nd, 1st, 3rd]
  const podiumOrder = [standings[1], standings[0], standings[2]].filter(Boolean);
  const podiumHtml = podiumOrder.map(p => {
    const av = getAvatarMeta(p.avatar);
    const col = getColorMeta(p.color);
    const crown = p.rank === 1 ? '👑' : p.rank === 2 ? '🥈' : '🥉';
    return `
      <div class="podium-col podium-${p.rank}">
        <div style="font-size:24px;margin-bottom:4px">${crown}</div>
        <div class="podium-avatar" style="background:${col.hex}">${av.emoji}</div>
        <div style="font-weight:900;font-size:15px;margin-bottom:8px">${esc(p.name)}</div>
        <div class="podium-block">
          <div style="font-size:24px">第 ${p.rank} 名</div>
          <div style="font-size:14px;opacity:0.85;margin-top:4px">${p.totalScore} 分</div>
        </div>
      </div>
    `;
  }).join('');

  const awardsHtml = (data.awards || []).map(a => `
    <div class="award-card">
      <div style="font-size:22px;margin-bottom:4px">${a.icon} <strong>${esc(a.title)}</strong></div>
      <div style="font-weight:800;color:var(--accent-2);margin-bottom:4px">${getAvatarMeta(a.avatar).emoji} ${esc(a.playerName)}</div>
      <div style="font-size:12px;color:var(--muted)">${esc(a.desc)}</div>
    </div>
  `).join('');

  const fullListHtml = standings.map(s => `
    <div class="result-row ${s.rank === 1 ? 'rank-1' : ''}">
      <div class="rank-badge">#${s.rank}</div>
      <div class="member-avatar" style="background:${getColorMeta(s.color).hex};width:38px;height:38px;font-size:20px">${getAvatarMeta(s.avatar).emoji}</div>
      <div>
        <div style="font-weight:800">${esc(s.name)} ${s.id === state.you ? '<span class="tag owner">你</span>' : ''}</div>
        <div style="font-size:12px;color:var(--muted)">单项冠军 ${s.wins} 次</div>
      </div>
      <div class="pts-pill">${s.totalScore} 分</div>
    </div>
  `).join('');

  appEl.innerHTML = `
    <section class="card" style="text-align:center">
      <span class="hero-badge">🎉 运动会圆满闭幕 🎉</span>
      <h1 style="margin:10px 0 4px;font-size:32px">🏆 总冠军颁奖盛典 🏆</h1>
      <div class="podium-stage">${podiumHtml}</div>

      ${awardsHtml ? `<h3 class="section-title" style="justify-content:center">🎭 本届胡闹趣味称号</h3><div class="awards-grid" style="text-align:left">${awardsHtml}</div>` : ''}

      <h3 class="section-title" style="margin-top:20px">📋 完整总积分榜</h3>
      <div class="result-list" style="text-align:left">${fullListHtml}</div>

      <div style="margin-top:20px;display:flex;gap:10px;justify-content:center;flex-wrap:wrap">
        ${isOwner ? `
          <button type="button" class="btn btn-primary" id="btn-replay">🔥 原班人马再来一届！</button>
          <button type="button" class="btn btn-secondary" id="btn-back-lobby">🏟️ 返回房间大厅换项目</button>
        ` : '<span style="color:var(--muted);font-size:14px">等待房主发起下一届或返回大厅…</span>'}
      </div>
    </section>
  `;

  appEl.querySelector('#btn-replay')?.addEventListener('click', () => sendMsg({ type: 'start' }));
  appEl.querySelector('#btn-back-lobby')?.addEventListener('click', () => sendMsg({ type: 'back_lobby' }));
}

function openRulesModal() {
  const listHtml = EVENTS.map(ev => `
    <div style="padding:12px;border-radius:12px;background:var(--surface-soft);border:1px solid var(--border);margin-bottom:10px">
      <div style="font-weight:800;font-size:15px;margin-bottom:4px">${ev.icon} ${ev.name}</div>
      <div style="font-size:13px;margin-bottom:4px">${ev.tagline}</div>
      <div style="font-size:12px;color:var(--muted)">🎮 ${ev.controls}</div>
      <div style="font-size:12px;color:var(--accent-3);margin-top:2px">💡 ${ev.tips}</div>
    </div>
  `).join('');

  modalEl.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
      <h2 id="modal-title" style="margin:0;font-size:20px">📖 胡闹运动会项目图鉴</h2>
      <button type="button" class="btn btn-ghost btn-sm" id="modal-close">关闭</button>
    </div>
    ${listHtml}
    <p style="font-size:12px;color:var(--muted);margin:10px 0 0">💡 比赛中按数字键 1–6 或点击底部表情栏，可在头顶弹出实时胡闹表情气泡，全房可见！</p>
  `;
  modalEl.querySelector('#modal-close')?.addEventListener('click', () => modalEl.close());
  modalEl.showModal();
}

// =========================================================
// Global Header Controls & Boot
// =========================================================
soundBtn.addEventListener('click', () => {
  const next = !isSoundEnabled();
  setSoundEnabled(next);
  soundBtn.textContent = next ? '音效:开' : '音效:关';
  soundBtn.setAttribute('aria-pressed', String(next));
});

rulesBtn.addEventListener('click', openRulesModal);

function syncThemeBtn() {
  const isLight = document.documentElement.dataset.theme === 'light';
  themeBtn.textContent = isLight ? '深色' : '浅色';
  themeBtn.setAttribute('aria-pressed', String(isLight));
}
themeBtn.addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  document.documentElement.dataset.theme = next;
  savePref(THEME_KEY, next);
  syncThemeBtn();
});
syncThemeBtn();

brandHomeBtn.addEventListener('click', () => {
  if (state.screen === 'home') return;
  if (state.mode === 'online') sendMsg({ type: 'leave' });
  cleanupConnection();
  state.screen = 'home';
  render();
});

topbarRoomBtn.addEventListener('click', () => {
  if (!state.room || state.mode !== 'online') return;
  navigator.clipboard?.writeText(inviteUrlForRoom(state.room.id))
    .then(() => showToast(`已复制房间 ${state.room.id} 邀请链接！`))
    .catch(() => showToast(`当前房间号：${state.room.id}`));
});

// Check URL ?room=XXXXXX on boot
const urlRoom = normalizeRoomCode(new URLSearchParams(window.location.search).get('room') || '');
if (ROOM_CODE_RE.test(urlRoom)) {
  state.joinCode = urlRoom;
}

render();
checkServerHealth();
