import { DurableObject } from 'cloudflare:workers';
import { ChaosRoom, generateRoomCode, normalizeRoomCode } from './dist/engine/room.mjs';
import { TICK_DT, TICK_RATE } from './dist/engine/constants.mjs';

function json(body, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

function allowedOriginsFor(env) {
  const list = String(env.ALLOWED_ORIGINS || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  if (env.GAME_URL) {
    try {
      const primary = new URL(env.GAME_URL).origin;
      if (!list.includes(primary)) list.unshift(primary);
    } catch {}
  }
  return list;
}

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.room = null;
    this.clients = new Map(); // WebSocket -> { playerId }
    this.tickTimer = null;
  }

  _ensureRoom(code) {
    if (!this.room) {
      this.room = new ChaosRoom(code, {
        onBroadcast: msg => {
          const raw = JSON.stringify(msg);
          for (const ws of this.clients.keys()) {
            try { ws.send(raw); } catch {}
          }
        },
      });
    }
    return this.room;
  }

  _syncLoop() {
    const needTick = this.room && this.room.isActive() && this.clients.size > 0;
    if (needTick && !this.tickTimer) {
      this.tickTimer = setInterval(() => {
        if (!this.room || !this.room.isActive() || this.clients.size === 0) {
          this._stopLoop();
          return;
        }
        this.room.step(TICK_DT);
      }, Math.round(1000 / TICK_RATE));
    } else if (!needTick && this.tickTimer) {
      this._stopLoop();
    }
  }

  _stopLoop() {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  async fetch(request) {
    const url = new URL(request.url);
    const wsMatch = /^\/ws\/rooms\/([A-Za-z0-9]{6})$/.exec(url.pathname);
    if (wsMatch && request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      const code = normalizeRoomCode(wsMatch[1]);
      const allowCreate = url.searchParams.get('create') === '1';
      if (!this.room && !allowCreate) {
        return json({ error: '房间不存在。' }, 404);
      }
      const room = this._ensureRoom(code);

      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      server.accept();

      const meta = { playerId: null };
      this.clients.set(server, meta);

      const sendTo = msg => {
        try { server.send(JSON.stringify(msg)); } catch {}
      };

      server.addEventListener('message', event => {
        let msg;
        try { msg = JSON.parse(event.data); } catch { return; }
        if (!msg || typeof msg !== 'object') return;

        if (msg.type === 'ping') {
          sendTo({ type: 'pong', t: msg.t, serverTime: Date.now() });
          return;
        }
        if (msg.type === 'join') {
          if (meta.playerId) return;
          const res = room.joinHuman({
            name: msg.name,
            avatar: msg.avatar,
            color: msg.color,
            token: msg.token,
          });
          if (res.error) return sendTo({ type: 'error', message: res.error });
          meta.playerId = res.member.id;
          sendTo({
            type: 'welcome',
            you: res.member.id,
            token: res.member.token,
            room: room.getLobbySnapshot(),
          });
          this._syncLoop();
          return;
        }

        if (!meta.playerId) return sendTo({ type: 'error', message: '请先加入房间。' });

        if (msg.type === 'input') room.handleInput(meta.playerId, msg);
        else if (msg.type === 'emote') room.handleEmote(meta.playerId, msg.emoji);
        else if (msg.type === 'profile') room.updateProfile(meta.playerId, msg);
        else if (msg.type === 'ready') room.setReady(meta.playerId, msg.ready);
        else if (msg.type === 'add_bot') {
          const r = room.addBot(meta.playerId);
          if (r.error) sendTo({ type: 'error', message: r.error });
        } else if (msg.type === 'remove_member') {
          const r = room.removeMember(meta.playerId, msg.memberId);
          if (r.error) sendTo({ type: 'error', message: r.error });
        } else if (msg.type === 'config') {
          const r = room.updateConfig(meta.playerId, msg);
          if (r.error) sendTo({ type: 'error', message: r.error });
        } else if (msg.type === 'start') {
          const r = room.startTournament(meta.playerId);
          if (r.error) sendTo({ type: 'error', message: r.error });
          this._syncLoop();
        } else if (msg.type === 'next_event') {
          const r = room.nextEvent(meta.playerId);
          if (r.error) sendTo({ type: 'error', message: r.error });
          this._syncLoop();
        } else if (msg.type === 'back_lobby') {
          const r = room.backToLobby(meta.playerId);
          if (r.error) sendTo({ type: 'error', message: r.error });
          this._syncLoop();
        } else if (msg.type === 'leave') {
          room.leaveMember(meta.playerId);
          meta.playerId = null;
          server.close(1000, 'Left');
        }
      });

      const onClose = () => {
        this.clients.delete(server);
        if (meta.playerId && this.room) {
          this.room.markDisconnected(meta.playerId);
          meta.playerId = null;
        }
        if (this.clients.size === 0 && this.room && !this.room.hasHumanMembers()) {
          this.room = null;
        }
        this._syncLoop();
      };
      server.addEventListener('close', onClose);
      server.addEventListener('error', onClose);

      return new Response(null, { status: 101, webSocket: client });
    }

    const createMatch = /^\/internal\/create\/([A-Za-z0-9]{6})$/.exec(url.pathname);
    if (request.method === 'POST' && createMatch) {
      const code = normalizeRoomCode(createMatch[1]);
      this._ensureRoom(code);
      return json({ code }, 201);
    }

    const infoMatch = /^\/api\/rooms\/([A-Za-z0-9]{6})$/.exec(url.pathname);
    if (request.method === 'GET' && infoMatch) {
      if (!this.room) return json({ error: '房间不存在。' }, 404);
      return json({ room: this.room.getLobbySnapshot() }, 200);
    }

    return json({ error: 'Not found' }, 404);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '';
    const allowedOrigins = allowedOriginsFor(env);
    if (origin && allowedOrigins.length > 0 && !allowedOrigins.includes(origin)) {
      return json({ error: '请从游戏页面打开联机。' }, 403);
    }

    const cors = {
      'Vary': 'Origin',
      ...(origin ? { 'Access-Control-Allow-Origin': origin } : {}),
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          ...cors,
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
          'Access-Control-Max-Age': '3600',
        },
      });
    }

    if (request.method === 'GET' && url.pathname === '/') {
      if (env.GAME_URL) return Response.redirect(env.GAME_URL, 302);
      return new Response('Chaos Sports API', { status: 200 });
    }

    if (request.method === 'GET' && url.pathname === '/api/health') {
      return Response.json(
        { online: true, game: 'chaos-sports' },
        { headers: { 'Cache-Control': 'no-store', ...cors } },
      );
    }

    if (request.method === 'POST' && url.pathname === '/api/rooms') {
      const code = generateRoomCode();
      const res = await env.ROOMS.getByName(code).fetch(
        new Request(`https://internal/internal/create/${code}`, { method: 'POST' }),
      );
      const headers = new Headers(res.headers);
      for (const [k, v] of Object.entries(cors)) headers.set(k, v);
      return new Response(res.body, { status: res.status, headers });
    }

    const infoMatch = /^\/api\/rooms\/([A-Za-z0-9]{6})$/.exec(url.pathname);
    if (infoMatch) {
      const code = normalizeRoomCode(infoMatch[1]);
      const res = await env.ROOMS.getByName(code).fetch(request);
      const headers = new Headers(res.headers);
      for (const [k, v] of Object.entries(cors)) headers.set(k, v);
      return new Response(res.body, { status: res.status, headers });
    }

    const wsMatch = /^\/ws\/rooms\/([A-Za-z0-9]{6})$/.exec(url.pathname);
    if (wsMatch) {
      const code = normalizeRoomCode(wsMatch[1]);
      return env.ROOMS.getByName(code).fetch(request);
    }

    return json({ error: '没有找到这个页面。' }, 404);
  },
};
