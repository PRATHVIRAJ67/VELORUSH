// Stunt friend challenge: the room moves on to the next level by itself, and the host can kick.
// Runs the real GameServer in-process with fake sockets; the end of each run is forced (riders
// marked as reported/complete) so the test takes seconds instead of riding every level.
//   - results schedule the next level (+15 s) when someone completed it, the same level when not
//   - only the host can start it early (NEXT_NOW); the timer starts it for everyone otherwise
//   - only the host can kick; the kicked rider gets LEFT {kicked}, leaves the list, cannot rejoin
// Usage: node tools/stunt-next-kick-test.mjs
import { GameServer } from '../server/GameServer.js';
import { STUNT_NEXT_DELAY } from '../server/Room.js';
import { C, S, PROTOCOL_VERSION } from '../shared/protocol.js';

let failures = 0;
const check = (c, msg) => {
  if (!c) failures++;
  console.log(c ? 'PASS' : 'FAIL', msg);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const game = new GameServer({ log: () => {} });
function player(name) {
  const p = { name, msgs: [] };
  p.client = game.connect({ send: (s) => p.msgs.push(JSON.parse(s)), isOpen: () => true, close() {}, terminate() {} });
  p.send = (t, m = {}) => game.message(p.client, JSON.stringify({ t, ...m }));
  p.last = (t) => [...p.msgs].reverse().find((m) => m.t === t);
  p.send(C.HELLO, { v: PROTOCOL_VERSION, name, look: { jersey: '#f00' }, bikeId: 'allround', stuntBikeId: 'allround' });
  p.id = p.last(S.WELCOME).id;
  return p;
}

/** Force the running challenge to end: `complete` decides whether anyone completed the level. */
function endRun(room, complete) {
  room.phase = 'racing';
  for (const r of room.race.racers) {
    r.reported = true;
    r.finished = true;
    r.complete = complete;
    r.finishTime = 30;
  }
  room.checkRaceEnd();
}

const host = player('Host');
const friend = player('Friend');
const extra = player('Extra');
host.send(C.CREATE, { mode: 'stunt', level: 'L01' });
const code = host.last(S.ROOM).room.code;
friend.send(C.JOIN, { code });
extra.send(C.JOIN, { code });
const room = game.rooms.get(code);
check(room.members.size === 3, 'three riders in the stunt room');

// ---- kick
friend.send(C.KICK, { id: extra.id });
check(room.members.has(extra.id), 'a rider who is not the host cannot kick');
host.send(C.KICK, { id: host.id });
check(room.members.has(host.id), 'the host cannot kick themselves');
host.send(C.KICK, { id: extra.id });
check(!room.members.has(extra.id), 'host kicked a rider');
check(extra.last(S.LEFT)?.kicked === true, 'kicked rider is told they were removed');
check(!host.last(S.ROOM).room.players.some((p) => p.id === extra.id), 'kicked rider gone from the lobby list');
extra.send(C.JOIN, { code });
check(!room.members.has(extra.id) && /removed/.test(extra.last(S.ERROR)?.msg || ''), 'kicked rider cannot rejoin by code');

// ---- level done → next level scheduled
for (const p of [host, friend]) p.send(C.READY, { ready: true });
host.send(C.START);
check(room.phase === 'countdown' && room.race.level.id === 'L01', 'challenge started on L01');
const t0 = Date.now();
endRun(room, true);
const next = host.last(S.ROOM).room.next;
check(room.phase === 'results' && next?.level === 'L02' && !next.retry, 'results schedule the next level (L02)');
check(Math.abs(next.at - t0 - STUNT_NEXT_DELAY * 1000) < 1000, `next level starts after ${STUNT_NEXT_DELAY}s`);
check(friend.last(S.ROOM).room.next?.level === 'L02', 'everyone sees the scheduled level');

friend.send(C.NEXT_NOW);
check(room.phase === 'results', 'a rider who is not the host cannot start it early');
host.msgs.length = friend.msgs.length = 0;
host.send(C.NEXT_NOW);
check(room.phase === 'countdown' && room.race.level.id === 'L02', 'host started the next level now');
check(host.last(S.START)?.level === 'L02' && friend.last(S.START)?.level === 'L02', 'both riders got the start for L02');
check(room.race.racers.length === 2, 'both riders ride it');

// ---- nobody completed → same level again, started by the timer
endRun(room, false);
check(room.next?.level === 'L02' && room.next.retry, 'nobody completed: the same level is scheduled again');
room.next.at = Date.now() + 300; // don't wait the full delay
friend.msgs.length = 0;
await sleep(700);
check(room.phase === 'countdown' && friend.last(S.START)?.level === 'L02', 'the timer started it by itself');

// ---- back to lobby cancels the chain
endRun(room, true);
friend.send(C.LOBBY, { ready: false });
check(room.phase === 'lobby' && !room.next && !host.last(S.ROOM).room.next, 'back to lobby cancels the next level');

console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
process.exit(failures ? 1 : 0);
