import test from 'node:test';
import assert from 'node:assert/strict';
import { EVENTS, TICK_DT } from '../dist/engine/constants.mjs';
import { computeEventRankings, createEventState, serializeEventState, stepEventState } from '../dist/engine/events.mjs';
import { computeAiInputs } from '../dist/engine/ai.mjs';
import { ChaosRoom } from '../dist/engine/room.mjs';
import { createChaosServer } from '../server.mjs';

const sampleMembers = [
  { id: 'p1', name: '闪电狐', avatar: 'fox', color: 'coral', isBot: true },
  { id: 'p2', name: '滚滚熊', avatar: 'panda', color: 'amber', isBot: true },
  { id: 'p3', name: '弹跳蛙', avatar: 'frog', color: 'mint', isBot: true },
  { id: 'p4', name: '暴走龙', avatar: 'dino', color: 'grape', isBot: true },
];

for (const ev of EVENTS) {
  test(`Event engine runs cleanly to completion: ${ev.id}`, () => {
    const state = createEventState(ev.id, sampleMembers, 12345);
    assert.equal(state.players.length, 4);

    let steps = 0;
    const maxSteps = Math.ceil((ev.duration + 3) / TICK_DT);
    while (!state.over && steps < maxSteps) {
      const inputs = computeAiInputs(state);
      stepEventState(state, inputs, TICK_DT);
      steps += 1;
      if (steps === 15) {
        const snap = serializeEventState(state);
        assert.equal(snap.eventId, ev.id);
        assert.equal(snap.players.length, 4);
      }
    }

    assert.equal(state.over, true, `${ev.id} should finish within duration`);
    const rankings = computeEventRankings(state);
    assert.equal(rankings.length, 4);
    assert.deepEqual(rankings.map(r => r.rank), [1, 2, 3, 4]);
    assert.ok(rankings[0].points >= rankings[3].points);
  });
}

test('ChaosRoom tournament lifecycle from lobby to podium', () => {
  const broadcasts = [];
  const room = new ChaosRoom('TEST01', { onBroadcast: msg => broadcasts.push(msg) });

  const h1 = room.joinHuman({ name: '玩家A', avatar: 'fox', color: 'coral' });
  assert.ok(h1.member);
  assert.equal(room.getOwnerId(), h1.member.id);

  const botRes = room.addBot(h1.member.id);
  assert.ok(botRes.bot);
  room.addBot(h1.member.id);

  // Configure 2 quick events
  room.updateConfig(h1.member.id, { eventIds: ['wobbly_sumo', 'chaos_soccer'] });
  assert.deepEqual(room.eventQueue, ['wobbly_sumo', 'chaos_soccer']);

  const startRes = room.startTournament(h1.member.id);
  assert.equal(startRes.ok, true);
  assert.equal(room.phase, 'countdown');

  // Step through countdown
  for (let i = 0; i < 120 && room.phase === 'countdown'; i++) room.step(TICK_DT);
  assert.equal(room.phase, 'playing');

  // Force event 1 end
  room.eventState.timeLeft = 0.01;
  room.step(TICK_DT);
  assert.equal(room.phase, 'event_result');

  // Advance to event 2
  room.nextEvent(h1.member.id);
  assert.equal(room.phase, 'countdown');
  for (let i = 0; i < 120 && room.phase === 'countdown'; i++) room.step(TICK_DT);
  assert.equal(room.phase, 'playing');
  assert.equal(room.eventState.eventId, 'chaos_soccer');

  // Force event 2 end -> podium
  room.eventState.timeLeft = 0.01;
  room.step(TICK_DT);
  assert.equal(room.phase, 'event_result');
  room.nextEvent(h1.member.id);
  assert.equal(room.phase, 'podium');

  const podiumMsg = broadcasts.find(b => b.type === 'podium');
  assert.ok(podiumMsg, 'should broadcast podium summary');
  assert.equal(podiumMsg.standings.length, 3);
});

test('End-to-end WebSocket multiplayer room flow', async () => {
  const { server } = createChaosServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseHttp = `http://127.0.0.1:${port}`;
  const baseWs = `ws://127.0.0.1:${port}`;

  try {
    // 1. Health & Create room via HTTP
    const health = await fetch(`${baseHttp}/api/health`).then(r => r.json());
    assert.equal(health.online, true);

    const created = await fetch(`${baseHttp}/api/rooms`, { method: 'POST' }).then(r => r.json());
    assert.match(created.code, /^[A-HJ-NP-Z2-9]{6}$/);

    const connectClient = (name, avatar) => new Promise((resolve, reject) => {
      const ws = new WebSocket(`${baseWs}/ws/rooms/${created.code}`);
      const inbox = [];
      const waiters = [];

      const nextOf = type => new Promise((res, rej) => {
        const idx = inbox.findIndex(m => m.type === type);
        if (idx >= 0) return res(inbox.splice(idx, 1)[0]);
        const timer = setTimeout(() => rej(new Error(`Timeout waiting for ${type}`)), 4000);
        waiters.push({ type, res: m => { clearTimeout(timer); res(m); } });
      });

      ws.addEventListener('open', () => {
        ws.send(JSON.stringify({ type: 'join', name, avatar, color: 'coral' }));
      });
      ws.addEventListener('message', ev => {
        const msg = JSON.parse(ev.data);
        const wIdx = waiters.findIndex(w => w.type === msg.type);
        if (wIdx >= 0) {
          const [w] = waiters.splice(wIdx, 1);
          w.res(msg);
        } else {
          inbox.push(msg);
        }
      });
      ws.addEventListener('error', reject);

      nextOf('welcome').then(welcome => resolve({ ws, welcome, nextOf })).catch(reject);
    });

    // 2. Two real clients connect to same room
    const c1 = await connectClient('小王', 'fox');
    const c2 = await connectClient('小李', 'panda');

    assert.equal(c1.welcome.room.id, created.code);
    assert.equal(c2.welcome.room.members.length, 2);

    // 3. Ping / Pong check
    c1.ws.send(JSON.stringify({ type: 'ping', t: 100 }));
    const pong = await c1.nextOf('pong');
    assert.equal(pong.t, 100);

    // 4. Start game & verify both clients receive snapshots and emote sync
    c1.ws.send(JSON.stringify({ type: 'config', eventIds: ['hurdle_dash'] }));
    c1.ws.send(JSON.stringify({ type: 'start' }));

    const [snap1, snap2] = await Promise.all([c1.nextOf('snapshot'), c2.nextOf('snapshot')]);
    assert.equal(snap1.eventId, 'hurdle_dash');
    assert.equal(snap2.state.players.length, 2);

    // Send input + emote from player 2, verify player 1 receives emote
    c2.ws.send(JSON.stringify({ type: 'input', dx: 1, dy: 0, jump: true, dash: false }));
    c2.ws.send(JSON.stringify({ type: 'emote', emoji: '🔥' }));
    const emote = await c1.nextOf('emote');
    assert.equal(emote.emoji, '🔥');
    assert.equal(emote.playerId, c2.welcome.you);

    c1.ws.close();
    c2.ws.close();
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
