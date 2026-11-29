import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { upgradeToWebSocket } from './ws-lite.mjs';
import { ChaosRoom, generateRoomCode, normalizeRoomCode } from './dist/engine/room.mjs';
import { TICK_DT, TICK_RATE } from './dist/engine/constants.mjs';

const PORT = Number(process.env.PORT ?? 8773);
const HOST = process.env.BIND_HOST ?? '0.0.0.0';
const ROOM_IDLE_MS = 30 * 60 * 1000;
const ROOM_LIMIT = 150;

const media = {
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
};

function detectLanIp() {
  const nets = networkInterfaces();
  for (const list of Object.values(nets)) {
    for (const net of list || []) {
      if (net.family === 'IPv4' && !net.internal) return net.address;
    }
  }
  return '';
}

const lanIp = detectLanIp();

function json(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

export function createChaosServer() {
  // code -> { room: ChaosRoom, clients: Map<LiteWebSocket, { playerId: string | null }> }
  const rooms = new Map();

  function getOrCreateRoom(code) {
    let entry = rooms.get(code);
    if (entry) return entry;
    const clients = new Map();
    const room = new ChaosRoom(code, {
      onBroadcast(msg) {
        const raw = JSON.stringify(msg);
        for (const ws of clients.keys()) {
          if (ws.readyState === 1) ws.send(raw);
        }
      },
    });
    entry = { room, clients };
    rooms.set(code, entry);
    return entry;
  }

  function sendTo(ws, msg) {
    if (ws.readyState === 1) ws.send(JSON.stringify(msg));
  }

  function cleanupRooms() {
    const now = Date.now();
    for (const [code, entry] of rooms) {
      const empty = entry.clients.size === 0 && !entry.room.hasConnectedHumans();
      if ((empty && now - entry.room.touched > 60_000) || now - entry.room.touched > ROOM_IDLE_MS) {
        rooms.delete(code);
      }
    }
  }

  // 30Hz authoritative simulation loop
  const tickInterval = setInterval(() => {
    for (const entry of rooms.values()) {
      if (entry.room.isActive()) {
        entry.room.step(TICK_DT);
      }
    }
  }, Math.round(1000 / TICK_RATE));

  const cleanupInterval = setInterval(cleanupRooms, 30_000);

  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');

    try {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

      if (req.method === 'GET' && url.pathname === '/api/health') {
        const lanUrl = lanIp ? `http://${lanIp}:${PORT}` : '';
        return json(res, 200, { online: true, game: 'chaos-sports', rooms: rooms.size, lanUrl });
      }

      if (req.method === 'POST' && url.pathname === '/api/rooms') {
        cleanupRooms();
        if (rooms.size >= ROOM_LIMIT) {
          return json(res, 503, { error: '当前房间数量已满，请稍后再试。' });
        }
        let code;
        do { code = generateRoomCode(); } while (rooms.has(code));
        getOrCreateRoom(code);
        return json(res, 201, { code });
      }

      const roomMatch = /^\/api\/rooms\/([A-Za-z0-9]{6})$/.exec(url.pathname);
      if (req.method === 'GET' && roomMatch) {
        const code = normalizeRoomCode(roomMatch[1]);
        const entry = rooms.get(code);
        if (!entry) return json(res, 404, { error: '房间不存在或已解散。' });
        return json(res, 200, { room: entry.room.getLobbySnapshot() });
      }

      if (!['GET', 'HEAD'].includes(req.method)) {
        return json(res, 405, { error: '不支持的请求方式。' });
      }

      const relative = url.pathname.replace(/^\/chaos-sports\/dist\//, '/').slice(1) || 'index.html';
      if (!/^(?:index\.html|style\.css|(?:app|renderer|audio|qr)\.mjs|engine\/[a-z-]+\.mjs)$/.test(relative)) {
        return json(res, 404, { error: '页面不存在。' });
      }

      const content = await readFile(new URL('./dist/' + relative, import.meta.url));
      const ext = relative.split('.').at(-1);
      res.writeHead(200, {
        'Content-Type': media[ext] || 'application/octet-stream',
        'Cache-Control': 'no-cache',
      });
      res.end(content);
    } catch (err) {
      const code = err?.code === 'ENOENT' ? 404 : 500;
      json(res, code, { error: code === 404 ? '文件不存在。' : '服务器内部错误。' });
    }
  });

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const match = /^\/ws\/rooms\/([A-Za-z0-9]{6})$/.exec(url.pathname);
    if (!match) {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const code = normalizeRoomCode(match[1]);
    const allowCreate = url.searchParams.get('create') === '1';
    let entry = rooms.get(code);
    if (!entry) {
      if (!allowCreate || rooms.size >= ROOM_LIMIT) {
        socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      entry = getOrCreateRoom(code);
    }

    const ws = upgradeToWebSocket(req, socket, head);
    if (!ws) return;

    const meta = { playerId: null };
    entry.clients.set(ws, meta);

    ws.on('message', raw => {
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;

      const { room } = entry;

      if (msg.type === 'ping') {
        sendTo(ws, { type: 'pong', t: msg.t, serverTime: Date.now() });
        return;
      }

      if (msg.type === 'join') {
        if (meta.playerId) return;
        const result = room.joinHuman({
          name: msg.name,
          avatar: msg.avatar,
          color: msg.color,
          token: msg.token,
        });
        if (result.error) {
          sendTo(ws, { type: 'error', message: result.error });
          return;
        }
        meta.playerId = result.member.id;
        sendTo(ws, {
          type: 'welcome',
          you: result.member.id,
          token: result.member.token,
          room: room.getLobbySnapshot(),
        });
        return;
      }

      if (!meta.playerId) {
        sendTo(ws, { type: 'error', message: '请先加入房间。' });
        return;
      }

      if (msg.type === 'input') {
        room.handleInput(meta.playerId, msg);
      } else if (msg.type === 'emote') {
        room.handleEmote(meta.playerId, msg.emoji);
      } else if (msg.type === 'profile') {
        room.updateProfile(meta.playerId, msg);
      } else if (msg.type === 'ready') {
        room.setReady(meta.playerId, msg.ready);
      } else if (msg.type === 'add_bot') {
        const res = room.addBot(meta.playerId);
        if (res.error) sendTo(ws, { type: 'error', message: res.error });
      } else if (msg.type === 'remove_member') {
        const res = room.removeMember(meta.playerId, msg.memberId);
        if (res.error) sendTo(ws, { type: 'error', message: res.error });
      } else if (msg.type === 'config') {
        const res = room.updateConfig(meta.playerId, msg);
        if (res.error) sendTo(ws, { type: 'error', message: res.error });
      } else if (msg.type === 'start') {
        const res = room.startTournament(meta.playerId);
        if (res.error) sendTo(ws, { type: 'error', message: res.error });
      } else if (msg.type === 'next_event') {
        const res = room.nextEvent(meta.playerId);
        if (res.error) sendTo(ws, { type: 'error', message: res.error });
      } else if (msg.type === 'back_lobby') {
        const res = room.backToLobby(meta.playerId);
        if (res.error) sendTo(ws, { type: 'error', message: res.error });
      } else if (msg.type === 'leave') {
        room.leaveMember(meta.playerId);
        meta.playerId = null;
        ws.close(1000, 'Left room');
      }
    });

    ws.on('close', () => {
      entry.clients.delete(ws);
      if (meta.playerId) {
        entry.room.markDisconnected(meta.playerId);
        meta.playerId = null;
      }
      if (entry.clients.size === 0 && !entry.room.hasHumanMembers()) {
        rooms.delete(code);
      }
    });
  });

  server.on('close', () => {
    clearInterval(tickInterval);
    clearInterval(cleanupInterval);
  });

  return { server, rooms };
}

const isMain = process.argv[1] && new URL(import.meta.url).pathname === process.argv[1];
if (isMain) {
  const { server } = createChaosServer();
  server.listen(PORT, HOST, () => {
    console.log(`🏆 胡闹运动会联机服务已启动:`);
    console.log(`   本机游玩: http://127.0.0.1:${PORT}`);
    if (lanIp) {
      console.log(`   局域网联机 (手机扫码/好友访问): http://${lanIp}:${PORT}`);
    }
  });
}
