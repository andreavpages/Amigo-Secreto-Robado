import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeRoom,
  serializeRoom,
  joinInRoom,
  applyAction,
  hostOf,
  sortedPlayers,
  giftOf,
  stealStatus,
  normalizeRoomCode,
  normalizeName,
  nameKey,
  freshState,
} from '../game.js';

const A = 'ana00001';
const B = 'beto0002';
const C = 'carla003';
const D = 'diego004';

function newRoom() {
  return normalizeRoom(null);
}

function add(room, pid, name, { online = true } = {}) {
  const res = joinInRoom(room, { pid, name, now: 1000 });
  assert.equal(res.ok, true, res.error);
  const next = res.room;
  if (online) next.players[pid].online = true; // simula la presencia en Firebase
  return next;
}

function act(room, pid, action) {
  const res = applyAction(room, pid, action);
  assert.equal(res.ok, true, res.error);
  return res.room;
}

function fail(room, pid, action) {
  const res = applyAction(room, pid, action);
  assert.equal(res.ok, false, 'La acción debía fallar');
  assert.equal(typeof res.error, 'string');
  return res.error;
}

function roomWith(names) {
  const ids = { Ana: A, Beto: B, Carla: C, Diego: D };
  let room = newRoom();
  for (const name of names) room = add(room, ids[name], name);
  return room;
}

// ---------------------------------------------------------------------------
// Salas, nombres y anfitrión
// ---------------------------------------------------------------------------

test('normaliza códigos de sala y nombres', () => {
  assert.equal(normalizeRoomCode(' amigos! '), 'AMIGOS');
  assert.equal(normalizeRoomCode('sala-2'), 'SALA2');
  assert.equal(normalizeName('  Ana   María  '), 'Ana María');
  assert.equal(normalizeName('x'.repeat(50)).length, 20);
  assert.equal(nameKey('José'), 'jose');
});

test('el primero en entrar es el anfitrión; si se desconecta, pasa al siguiente conectado', () => {
  let room = roomWith(['Ana', 'Beto', 'Carla']);
  assert.equal(hostOf(room), A);
  room = structuredClone(room);
  room.players[A].online = false;
  assert.equal(hostOf(room), B);
  room.players[B].online = false;
  room.players[C].online = false;
  assert.equal(hostOf(room), A, 'si nadie está conectado, manda el más antiguo');
});

test('no permite nombres repetidos entre jugadores conectados', () => {
  const room = roomWith(['Ana']);
  const res = joinInRoom(room, { pid: 'otra0009', name: 'ana', now: 1000 });
  assert.equal(res.ok, false);
  assert.match(res.error, /nombre ya está en uso/);
});

test('en la sala de espera libera el nombre de alguien desconectado', () => {
  let room = roomWith(['Ana']);
  room.players[A].online = false;
  const res = joinInRoom(room, { pid: 'nueva009', name: 'Ana', now: 2000 });
  assert.equal(res.ok, true);
  assert.equal(res.room.players[A], undefined);
  assert.equal(res.room.players['nueva009'].name, 'Ana');
});

test('reconecta al mismo jugador sin cambiarle el nombre', () => {
  const room = roomWith(['Ana', 'Beto']);
  const res = joinInRoom(room, { pid: A, name: 'Otro Nombre', now: 5000 });
  assert.equal(res.ok, true);
  assert.equal(res.room.players[A].name, 'Ana');
  assert.equal(res.room.players[A].joinedAt, room.players[A].joinedAt);
  assert.equal(Object.keys(res.room.players).length, 2);
});

test('no deja entrar jugadores nuevos cuando la partida ya comenzó', () => {
  let room = roomWith(['Ana', 'Beto', 'Carla']);
  room = act(room, A, { type: 'start' });
  const res = joinInRoom(room, { pid: D, name: 'Diego', now: 9000 });
  assert.equal(res.ok, false);
  assert.match(res.error, /ya comenzó/);
  // pero el mismo jugador sí puede volver a conectarse
  const back = joinInRoom(room, { pid: B, name: 'Beto', now: 9000 });
  assert.equal(back.ok, true);
});

test('solo el anfitrión inicia y se necesitan al menos 3 jugadores', () => {
  let room = roomWith(['Ana', 'Beto']);
  assert.match(fail(room, A, { type: 'start' }), /al menos 3/);
  room = roomWith(['Ana', 'Beto', 'Carla']);
  assert.match(fail(room, B, { type: 'start' }), /anfitrión/);
  room = act(room, A, { type: 'start' });
  assert.equal(room.state.stage, 'playing');
  assert.equal(room.state.order.length, 3);
  assert.deepEqual(room.state.order.slice().sort(), [A, B, C].sort());
  assert.deepEqual(Object.keys(room.state.gifts).sort(), ['1', '2', '3']);
  assert.equal(room.state.cur, room.state.order[0]);
  assert.equal(room.state.spinNonce, 1);
  assert.match(fail(room, A, { type: 'start' }), /ya comenzó/);
});

test('el anfitrión configura reglas solo en la sala de espera', () => {
  let room = roomWith(['Ana', 'Beto', 'Carla']);
  assert.match(fail(room, B, { type: 'config', maxSteals: 3 }), /anfitrión/);
  room = act(room, A, { type: 'config', maxSteals: 3, finalSwap: true });
  assert.deepEqual(room.state.config, { maxSteals: 3, finalSwap: true });
  room = act(room, A, { type: 'config', maxSteals: 99, finalSwap: false });
  assert.deepEqual(room.state.config, { maxSteals: 3, finalSwap: false });
  room = act(room, A, { type: 'start' });
  assert.match(fail(room, A, { type: 'config', maxSteals: 1 }), /partida en curso/);
});

test('quitar jugadores y salir solo funcionan en la sala de espera', () => {
  let room = roomWith(['Ana', 'Beto', 'Carla']);
  assert.match(fail(room, B, { type: 'kick', target: C }), /anfitrión/);
  room = act(room, A, { type: 'kick', target: C });
  assert.equal(room.players[C], undefined);
  const left = act(room, B, { type: 'leave' });
  assert.equal(left.players[B], undefined);
  assert.equal(Object.keys(left.players).length, 1);
  room = roomWith(['Ana', 'Beto', 'Carla']);
  room = act(room, A, { type: 'start' });
  assert.match(fail(room, B, { type: 'leave' }), /partida en curso/);
  assert.match(fail(room, A, { type: 'kick', target: B }), /sala de espera/);
});

// ---------------------------------------------------------------------------
// Turnos, robos y congelamiento
// ---------------------------------------------------------------------------

test('partida completa: abrir, robar, turno inmediato de la víctima, bloqueo, congelado y fin', () => {
  let room = roomWith(['Ana', 'Beto', 'Carla']);
  room = act(room, A, { type: 'start' });
  const [p1, p2, p3] = room.state.order;

  // Turno del primero: abre el regalo 1
  assert.match(fail(room, p2, { type: 'open', gift: '1' }), /No es tu turno/);
  assert.match(fail(room, p1, { type: 'open', gift: '9' }), /no existe/);
  room = act(room, p1, { type: 'open', gift: '1' });
  assert.equal(room.state.gifts['1'].o, p1);
  assert.equal(room.state.cur, p2);

  // El segundo le roba el regalo 1 al primero
  assert.match(fail(room, p2, { type: 'steal', gift: '2' }), /aún no está abierto/);
  room = act(room, p2, { type: 'steal', gift: '1' });
  assert.equal(room.state.gifts['1'].o, p2);
  assert.equal(room.state.gifts['1'].s, 1);
  assert.equal(room.state.cur, p1, 'la víctima juega de inmediato');
  assert.equal(room.state.blockedGift, '1');
  assert.equal(room.state.blockedPlayer, p1);

  // La víctima no puede recuperar de inmediato lo que le quitaron
  assert.match(fail(room, p1, { type: 'steal', gift: '1' }), /de inmediato/);
  assert.equal(stealStatus(room, '1', p1).blocked, true);
  assert.equal(stealStatus(room, '1', p1).canSteal, false);
  assert.equal(stealStatus(room, '1', p2).mine, true);

  // Pero sí puede abrir un regalo nuevo; el turno sigue con el tercero
  room = act(room, p1, { type: 'open', gift: '2' });
  assert.equal(room.state.gifts['2'].o, p1);
  assert.equal(room.state.cur, p3);
  assert.equal(room.state.blockedGift, null);

  // El tercero roba el regalo 2; su turno regular ya quedó consumido
  room = act(room, p3, { type: 'steal', gift: '2' });
  assert.equal(room.state.gifts['2'].o, p3);
  assert.equal(room.state.cur, p1);
  assert.equal(room.state.gifts['1'].o, p2);

  // La víctima no puede recuperar el 2, pero sí robar otro regalo abierto
  assert.match(fail(room, p1, { type: 'steal', gift: '2' }), /de inmediato/);
  room = act(room, p1, { type: 'steal', gift: '1' });
  assert.equal(room.state.gifts['1'].o, p1);
  assert.equal(room.state.gifts['1'].s, 2, 'segundo robo: queda congelado');
  assert.equal(room.state.cur, p2);
  assert.equal(stealStatus(room, '1', p2).frozen, true);

  // El tercero ya no tiene turno regular; el segundo (víctima) abre el último regalo y termina
  assert.match(fail(room, p2, { type: 'steal', gift: '1' }), /de inmediato|congelado/);
  room = act(room, p2, { type: 'open', gift: '3' });
  assert.equal(room.state.stage, 'done');
  assert.equal(room.state.cur, null);

  assert.equal(giftOf(room, p1), '1');
  assert.equal(giftOf(room, p2), '3');
  assert.equal(giftOf(room, p3), '2');
  assert.equal(room.state.gifts['1'].s, 2);
  assert.ok(room.state.log.some((e) => e.text.includes('congelado')));

  // Ya no se puede jugar
  assert.match(fail(room, p1, { type: 'steal', gift: '2' }), /no está en curso/);
  assert.match(fail(room, p1, { type: 'open', gift: '1' }), /no está en curso/);
});

test('un regalo con el máximo de robos alcanzado queda congelado para todos', () => {
  let room = roomWith(['Ana', 'Beto', 'Carla']);
  room = act(room, A, { type: 'config', maxSteals: 1 });
  room = act(room, A, { type: 'start' });
  const [p1, p2, p3] = room.state.order;

  room = act(room, p1, { type: 'open', gift: '1' });
  room = act(room, p2, { type: 'steal', gift: '1' }); // queda congelado (1 robo)
  assert.equal(stealStatus(room, '1', p3).frozen, true);
  assert.equal(stealStatus(room, '1', p2).mine, true);

  room = act(room, p1, { type: 'open', gift: '2' });
  assert.equal(room.state.cur, p3);
  const error = fail(room, p3, { type: 'steal', gift: '1' });
  assert.match(error, /congelado/);
  assert.match(error, /robado 1 vez/);

  room = act(room, p3, { type: 'steal', gift: '2' }); // el 2 también queda congelado
  room = act(room, p1, { type: 'open', gift: '3' });
  assert.equal(room.state.stage, 'done');
  assert.equal(giftOf(room, p1), '3');
  assert.equal(giftOf(room, p2), '1');
  assert.equal(giftOf(room, p3), '2');
});

test('no se puede robar el propio regalo ni abrir uno ya abierto', () => {
  let room = roomWith(['Ana', 'Beto', 'Carla']);
  room = act(room, A, { type: 'start' });
  const [p1, p2, p3] = room.state.order;
  room = act(room, p1, { type: 'open', gift: '1' });
  assert.match(fail(room, p1, { type: 'open', gift: '1' }), /No es tu turno/);
  room = act(room, p2, { type: 'open', gift: '2' });
  assert.match(fail(room, p3, { type: 'open', gift: '1' }), /ya está abierto/);
  assert.match(fail(room, p2, { type: 'steal', gift: '2' }), /No es tu turno/);
  room = act(room, p3, { type: 'steal', gift: '1' }); // p3 roba el 1 a p1
  assert.equal(room.state.cur, p1);
  room = act(room, p1, { type: 'steal', gift: '2' }); // p1 roba el 2 a p2
  assert.equal(room.state.gifts['2'].o, p1);
  assert.equal(room.state.cur, p2);
  // p2 no puede recuperar de inmediato el regalo 2 que acaba de perder
  assert.match(fail(room, p2, { type: 'steal', gift: '2' }), /de inmediato/);
  // y el regalo 1 ya no es suyo
  assert.equal(stealStatus(room, '1', p2).mine, false);
});

test('el bloqueo de recuperación inmediata solo aplica a la víctima del último robo', () => {
  let room = roomWith(['Ana', 'Beto', 'Carla']);
  room = act(room, A, { type: 'start' });
  const [p1, p2, p3] = room.state.order;
  room = act(room, p1, { type: 'open', gift: '1' });
  room = act(room, p2, { type: 'open', gift: '2' });
  room = act(room, p3, { type: 'steal', gift: '1' }); // víctima p1, bloqueado el 1 para p1
  assert.equal(room.state.blockedPlayer, p1);
  room = act(room, p1, { type: 'steal', gift: '2' }); // el bloqueo pasa a p2 por el regalo 2
  assert.equal(room.state.blockedGift, '2');
  assert.equal(room.state.blockedPlayer, p2);
  assert.equal(stealStatus(room, '1', p2).blocked, false, 'p2 no tiene bloqueado el regalo 1');
  assert.equal(room.state.cur, p2);
});

test('el orden de los turnos respeta la ruleta aunque las víctimas jueguen de inmediato', () => {
  let room = roomWith(['Ana', 'Beto', 'Carla', 'Diego']);
  room = act(room, A, { type: 'config', maxSteals: 3 });
  room = act(room, A, { type: 'start' });
  const [p1, p2, p3, p4] = room.state.order;

  // p1 abre, p2 roba a p1, p1 (víctima) abre otro, luego sigue p3 (no p2)
  room = act(room, p1, { type: 'open', gift: '1' });
  room = act(room, p2, { type: 'steal', gift: '1' });
  room = act(room, p1, { type: 'open', gift: '2' });
  assert.equal(room.state.cur, p3);

  // p3 abre, p4 roba a p3, p3 roba a p2, p2 roba a p1, p1 abre el último: fin
  room = act(room, p3, { type: 'open', gift: '3' });
  room = act(room, p4, { type: 'steal', gift: '3' }); // víctima p3 (bloquea 3)
  assert.equal(room.state.cur, p3);
  assert.equal(stealStatus(room, '3', p3).canSteal, false);
  room = act(room, p3, { type: 'steal', gift: '1' }); // víctima p2 (bloquea 1)
  assert.equal(room.state.cur, p2);
  room = act(room, p2, { type: 'steal', gift: '2' }); // víctima p1 (bloquea 2)
  assert.equal(room.state.cur, p1);
  assert.equal(room.state.blockedGift, '2');
  assert.equal(room.state.blockedPlayer, p1);
  room = act(room, p1, { type: 'open', gift: '4' });
  assert.equal(room.state.stage, 'done');
  assert.deepEqual(room.state.gifts, {
    1: { o: p3, s: 2 },
    2: { o: p2, s: 1 },
    3: { o: p4, s: 1 },
    4: { o: p1, s: 0 },
  });
});

// ---------------------------------------------------------------------------
// Intercambio final y reinicio
// ---------------------------------------------------------------------------

test('intercambio final: solo decide quien salió primero; luego se reinicia conservando reglas', () => {
  let room = roomWith(['Ana', 'Beto', 'Carla']);
  room = act(room, A, { type: 'config', maxSteals: 3, finalSwap: true });
  room = act(room, A, { type: 'start' });
  const [p1, p2, p3] = room.state.order;
  room = act(room, p1, { type: 'open', gift: '1' });
  room = act(room, p2, { type: 'open', gift: '2' });
  room = act(room, p3, { type: 'open', gift: '3' });
  assert.equal(room.state.stage, 'final');
  assert.equal(room.state.cur, p1);

  assert.match(fail(room, p2, { type: 'finalSwap', with: p3 }), /Solo la primera persona/);
  assert.match(fail(room, p1, { type: 'finalSwap', with: p1 }), /no es posible/);
  assert.match(fail(room, p1, { type: 'finalSwap', with: 'nadie000' }), /no es posible/);
  assert.match(fail(room, p1, { type: 'open', gift: '9' }), /no está en curso|no existe/);

  room = act(room, p1, { type: 'finalSwap', with: p3 });
  assert.equal(room.state.stage, 'done');
  assert.equal(room.state.cur, null);
  assert.equal(giftOf(room, p1), '3');
  assert.equal(giftOf(room, p3), '1');
  assert.equal(giftOf(room, p2), '2');

  // Reinicio: solo el anfitrión, solo al terminar
  assert.match(fail(room, B, { type: 'reset' }), /anfitrión/);
  room = act(room, A, { type: 'reset' });
  assert.equal(room.state.stage, 'lobby');
  assert.deepEqual(room.state.gifts, {});
  assert.deepEqual(room.state.order, []);
  assert.equal(room.state.log.length, 0);
  assert.deepEqual(room.state.config, { maxSteals: 3, finalSwap: true });
  assert.equal(room.state.spinNonce, 1, 'la ruleta conserva el contador para volver a girar');
  assert.deepEqual(sortedPlayers(room).map((p) => p.name), ['Ana', 'Beto', 'Carla']);
  assert.match(fail(room, A, { type: 'reset' }), /cuando el juego terminó/);
});

test('intercambio final: quedarse con el propio regalo también termina el juego', () => {
  let room = roomWith(['Ana', 'Beto', 'Carla']);
  room = act(room, A, { type: 'config', finalSwap: true });
  room = act(room, A, { type: 'start' });
  const [p1, p2, p3] = room.state.order;
  room = act(room, p1, { type: 'open', gift: '1' });
  room = act(room, p2, { type: 'open', gift: '2' });
  room = act(room, p3, { type: 'open', gift: '3' });
  assert.equal(room.state.stage, 'final');
  assert.match(fail(room, p2, { type: 'finalKeep' }), /Solo la primera persona/);
  room = act(room, p1, { type: 'finalKeep' });
  assert.equal(room.state.stage, 'done');
  assert.equal(giftOf(room, p1), '1');
  assert.ok(room.state.log.some((e) => e.text.includes('quedarse con su regalo')));
});

test('al reiniciar y volver a girar, la ruleta avanza de nonce y hace un orden nuevo', () => {
  let room = roomWith(['Ana', 'Beto', 'Carla']);
  room = act(room, A, { type: 'start' });
  const [p1, p2, p3] = room.state.order;
  room = act(room, p1, { type: 'open', gift: '1' });
  room = act(room, p2, { type: 'open', gift: '2' });
  room = act(room, p3, { type: 'open', gift: '3' });
  assert.equal(room.state.stage, 'done');
  room = act(room, A, { type: 'reset' });
  room = act(room, A, { type: 'start' });
  assert.equal(room.state.spinNonce, 2);
  assert.equal(room.state.stage, 'playing');
  assert.equal(room.state.cur, room.state.order[0]);
  assert.deepEqual(Object.keys(room.state.gifts).sort(), ['1', '2', '3']);
});

test('cerrar sala: solo el anfitrión y solo cuando el juego terminó', () => {
  let room = roomWith(['Ana', 'Beto', 'Carla']);
  room = act(room, A, { type: 'start' });
  const [p1, p2, p3] = room.state.order;

  assert.match(fail(room, A, { type: 'close' }), /cuando el juego terminó/);
  room = act(room, p1, { type: 'open', gift: '1' });
  room = act(room, p2, { type: 'open', gift: '2' });
  room = act(room, p3, { type: 'open', gift: '3' });
  assert.equal(room.state.stage, 'done');

  const host = hostOf(room);
  const other = [A, B, C].find((id) => id !== host);
  assert.match(fail(room, other, { type: 'close' }), /anfitrión/);

  const res = applyAction(room, host, { type: 'close' });
  assert.equal(res.ok, true, res.error);
  assert.equal(res.closed, true);
  assert.equal(res.room.state.stage, 'done', 'la sala se borra en la app, no se altera el estado');
});

// ---------------------------------------------------------------------------
// Normalización de datos (lo que llega de Firebase)
// ---------------------------------------------------------------------------

test('normalizeRoom tolera datos incompletos o basura y descarta nodos fantasma', () => {
  const raw = {
    players: {
      [A]: { name: 'Ana', joinedAt: 5, online: true },
      [B]: { name: '   ', joinedAt: 6 }, // sin nombre -> fantasma
      [C]: { online: true }, // nodo de presencia suelto -> fantasma
      [D]: { name: 'Diego', joinedAt: '7', online: 'sí' },
    },
    lastJoin: '7',
    logSeq: 3,
    state: {
      stage: 'raro',
      config: { maxSteals: 9, finalSwap: 1 },
      cur: '',
      blockedGift: '',
      order: 'no-es-array',
      gifts: { 1: { o: A, s: 1 }, 2: null, 3: { s: 'x' } },
      log: [{ text: 'hola', kind: 'open' }, { nada: true }, null],
      spinNonce: '4',
    },
  };
  const room = normalizeRoom(raw);
  assert.deepEqual(Object.keys(room.players).sort(), [A, D].sort());
  assert.equal(room.players[D].online, false);
  assert.equal(room.players[D].joinedAt, 7);
  assert.equal(room.state.stage, 'lobby');
  assert.deepEqual(room.state.config, { maxSteals: 2, finalSwap: false });
  assert.equal(room.state.cur, null);
  assert.equal(room.state.blockedGift, null);
  assert.deepEqual(room.state.order, []);
  assert.deepEqual(room.state.gifts, { 1: { o: A, s: 1 }, 3: { o: null, s: 0 } });
  assert.equal(room.state.log.length, 1);
  assert.equal(room.state.spinNonce, 4);
  assert.equal(room.logSeq, 3);

  const empty = normalizeRoom(null);
  assert.deepEqual(empty.players, {});
  assert.equal(empty.state.stage, 'lobby');
});

test('serializeRoom conserva lo esencial y applyAction no muta la sala original', () => {
  let room = roomWith(['Ana', 'Beto', 'Carla']);
  const snapshot = structuredClone(room);
  room = act(room, A, { type: 'start' });
  assert.equal(snapshot.state.stage, 'lobby');
  assert.deepEqual(Object.keys(snapshot.state.gifts), []);

  const saved = serializeRoom(room);
  assert.deepEqual(Object.keys(saved).sort(), ['lastJoin', 'logSeq', 'players', 'state']);
  const revived = normalizeRoom(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(revived, room);

  assert.match(fail(room, 'desconocido', { type: 'start' }), /No estás en esta sala/);
  const res = applyAction(room, A, { type: 'inventada' });
  assert.equal(res.ok, false);
  assert.match(res.error, /desconocida/);
});

test('freshState conserva solo lo indicado', () => {
  const s = freshState({ maxSteals: 3, finalSwap: true, spinNonce: 7, cur: 'x' });
  assert.equal(s.stage, 'lobby');
  assert.deepEqual(s.config, { maxSteals: 3, finalSwap: true });
  assert.equal(s.spinNonce, 7);
  assert.equal(s.cur, null);
});
