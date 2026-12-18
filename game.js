// Reglas puras de Amigo Secreto Robado.
// Sin dependencias del navegador ni de Firebase: se usa igual en la página y en los tests.

export const MIN_PLAYERS = 3;
export const MAX_PLAYERS = 20;
export const STAGES = ['lobby', 'playing', 'final', 'done'];

export function normalizeRoomCode(value) {
  return String(value ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 12);
}

export function normalizeName(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 20);
}

export function nameKey(name) {
  return String(name)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function validPid(pid) {
  return typeof pid === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(pid);
}

export function newPid() {
  const bytes = new Uint8Array(12);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function shuffle(list, rng = Math.random) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function freshState(keep = null) {
  return {
    stage: 'lobby',
    config: {
      maxSteals: keep?.maxSteals ?? 2,
      finalSwap: keep?.finalSwap ?? false,
    },
    order: [],
    cur: null,
    nextIdx: 0,
    blockedGift: null,
    blockedPlayer: null,
    gifts: {},
    log: [],
    spinNonce: keep?.spinNonce ?? 0,
    spinAt: 0,
  };
}

/** Convierte lo que llega de la base de datos (posiblemente incompleto) en una sala válida. */
export function normalizeRoom(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};

  const players = {};
  const srcPlayers = r.players && typeof r.players === 'object' ? r.players : {};
  for (const [id, p] of Object.entries(srcPlayers)) {
    if (!p || typeof p !== 'object') continue;
    const name = normalizeName(p.name);
    if (!name) continue; // ignora nodos fantasma (p. ej. presencia suelta)
    players[id] = {
      name,
      joinedAt: Number(p.joinedAt) || 0,
      online: p.online === true,
    };
  }

  const st = r.state && typeof r.state === 'object' ? r.state : {};
  const cfg = st.config && typeof st.config === 'object' ? st.config : {};
  const maxSteals = [1, 2, 3].includes(Number(cfg.maxSteals)) ? Number(cfg.maxSteals) : 2;

  const gifts = {};
  if (st.gifts && typeof st.gifts === 'object') {
    for (const [gid, g] of Object.entries(st.gifts)) {
      if (!g || typeof g !== 'object') continue;
      gifts[String(gid)] = {
        o: typeof g.o === 'string' ? g.o : null,
        s: Number(g.s) || 0,
      };
    }
  }

  const order = Array.isArray(st.order) ? st.order.filter((x) => typeof x === 'string') : [];
  const log = Array.isArray(st.log)
    ? st.log
        .filter((e) => e && typeof e === 'object' && typeof e.text === 'string')
        .map((e) => ({
          id: Number(e.id) || 0,
          t: Number(e.t) || 0,
          kind: String(e.kind || 'system'),
          text: e.text,
        }))
    : [];

  return {
    players,
    lastJoin: Number(r.lastJoin) || 0,
    logSeq: Number(r.logSeq) || 0,
    state: {
      stage: STAGES.includes(st.stage) ? st.stage : 'lobby',
      config: { maxSteals, finalSwap: cfg.finalSwap === true },
      order,
      cur: typeof st.cur === 'string' && st.cur ? st.cur : null,
      nextIdx: Number(st.nextIdx) || 0,
      blockedGift: st.blockedGift != null && st.blockedGift !== '' ? String(st.blockedGift) : null,
      blockedPlayer: typeof st.blockedPlayer === 'string' ? st.blockedPlayer : null,
      gifts,
      log,
      spinNonce: Number(st.spinNonce) || 0,
      spinAt: Number(st.spinAt) || 0,
    },
  };
}

/** Forma mínima y limpia que se guarda en la base de datos. */
export function serializeRoom(room) {
  return {
    players: room.players,
    lastJoin: room.lastJoin,
    logSeq: room.logSeq,
    state: room.state,
  };
}

export function cloneRoom(room) {
  return JSON.parse(JSON.stringify(room));
}

export function sortedPlayers(room) {
  return Object.entries(room.players)
    .map(([id, p]) => ({ id, ...p }))
    .sort((a, b) => a.joinedAt - b.joinedAt || a.id.localeCompare(b.id));
}

/** El anfitrión es el jugador más antiguo que esté conectado (o el más antiguo si nadie lo está). */
export function hostOf(room) {
  const list = sortedPlayers(room);
  return (list.find((p) => p.online) || list[0])?.id || null;
}

export function playerName(room, pid) {
  return room.players[pid]?.name || 'alguien';
}

export function giftOf(room, pid) {
  for (const [gid, g] of Object.entries(room.state.gifts)) {
    if (g.o === pid) return gid;
  }
  return null;
}

function addLog(room, kind, text, now) {
  room.logSeq += 1;
  room.state.log.push({ id: room.logSeq, t: now, kind, text });
  if (room.state.log.length > 80) room.state.log.splice(0, room.state.log.length - 80);
}

function fail(error) {
  return { ok: false, error };
}

/**
 * Une (o reconecta) a un jugador. `room` debe venir de normalizeRoom.
 * No modifica `room`: devuelve una sala nueva.
 */
export function joinInRoom(room, { pid, name, now = Date.now() }) {
  const cleanName = normalizeName(name);
  if (!cleanName) return fail('Escribe tu nombre para entrar.');
  if (!validPid(pid)) return fail('Identificador de jugador inválido.');

  const next = cloneRoom(room);

  if (next.players[pid]) {
    // Reconexión: conserva su nombre y su lugar.
    return { ok: true, room: next, pid, name: next.players[pid].name, created: false };
  }

  if (next.state.stage !== 'lobby') {
    return fail('La partida ya comenzó. Pide al anfitrión que la reinicie para poder entrar.');
  }

  const key = nameKey(cleanName);
  const clash = Object.entries(next.players).find(([, p]) => nameKey(p.name) === key);
  if (clash) {
    const [clashId, clashPlayer] = clash;
    if (clashPlayer.online) {
      return fail('Ese nombre ya está en uso en esta sala. Prueba con otro.');
    }
    // En la sala de espera, si el nombre era de alguien desconectado, se libera.
    delete next.players[clashId];
  }

  if (Object.keys(next.players).length >= MAX_PLAYERS) {
    return fail(`La sala está llena (máximo ${MAX_PLAYERS} jugadores).`);
  }

  next.lastJoin = Math.max(now, next.lastJoin + 1);
  next.players[pid] = { name: cleanName, joinedAt: next.lastJoin, online: false };
  return { ok: true, room: next, pid, name: cleanName, created: true };
}

function finishGame(room, now) {
  const s = room.state;
  s.blockedGift = null;
  s.blockedPlayer = null;
  s.cur = null;
  if (s.config.finalSwap) {
    s.stage = 'final';
    s.cur = s.order[0];
    addLog(
      room,
      'final',
      `Intercambio final: ${playerName(room, s.order[0])} puede quedarse con su regalo o cambiarlo con quien quiera.`,
      now,
    );
  } else {
    s.stage = 'done';
    addLog(room, 'system', '🎉 ¡Juego terminado! Todos tienen su regalo.', now);
  }
}

/**
 * Aplica una acción de juego. Devuelve { ok: true, room } con una sala nueva,
 * o { ok: false, error }. No modifica la sala recibida.
 */
export function applyAction(inputRoom, pid, action, now = Date.now()) {
  const room = cloneRoom(inputRoom);
  const s = room.state;
  const player = room.players[pid];
  if (!player) return fail('No estás en esta sala.');
  const host = hostOf(room);
  const type = String(action?.type || '');

  switch (type) {
    case 'start': {
      if (pid !== host) return fail('Solo el anfitrión ★ puede iniciar la partida.');
      if (s.stage !== 'lobby') return fail('La partida ya comenzó.');
      const players = sortedPlayers(room);
      if (players.length < MIN_PLAYERS) {
        return fail(`Se necesitan al menos ${MIN_PLAYERS} jugadores para empezar.`);
      }
      const order = shuffle(players.map((p) => p.id));
      const gifts = {};
      order.forEach((_, i) => {
        gifts[String(i + 1)] = { o: null, s: 0 };
      });
      s.stage = 'playing';
      s.order = order;
      s.cur = order[0];
      s.nextIdx = 0;
      s.blockedGift = null;
      s.blockedPlayer = null;
      s.gifts = gifts;
      s.log = [];
      s.spinNonce = (s.spinNonce || 0) + 1;
      s.spinAt = now;
      addLog(room, 'system', `${player.name} giró la ruleta y comenzó la partida 🎡`, now);
      addLog(
        room,
        'system',
        'Orden de turnos: ' +
          order.map((id, i) => `${i + 1}º ${playerName(room, id)}`).join(' → '),
        now,
      );
      return { ok: true, room };
    }

    case 'config': {
      if (pid !== host) return fail('Solo el anfitrión ★ puede cambiar las reglas.');
      if (s.stage !== 'lobby') return fail('Las reglas ya no se pueden cambiar con la partida en curso.');
      const ms = Number(action.maxSteals);
      if ([1, 2, 3].includes(ms)) s.config.maxSteals = ms;
      if (typeof action.finalSwap === 'boolean') s.config.finalSwap = action.finalSwap;
      return { ok: true, room };
    }

    case 'leave': {
      if (s.stage !== 'lobby') return fail('No puedes salir con la partida en curso.');
      delete room.players[pid];
      return { ok: true, room, removed: [pid] };
    }

    case 'kick': {
      if (pid !== host) return fail('Solo el anfitrión ★ puede quitar jugadores.');
      if (s.stage !== 'lobby') return fail('Solo se pueden quitar jugadores en la sala de espera.');
      const target = String(action.target || '');
      if (target === pid) return fail('Para salir tú, usa «Salir de la sala».');
      if (!room.players[target]) return fail('Ese jugador ya no está en la sala.');
      delete room.players[target];
      return { ok: true, room, removed: [target] };
    }

    case 'open': {
      if (s.stage !== 'playing') return fail('La partida no está en curso.');
      if (s.cur !== pid) return fail('No es tu turno.');
      const gid = String(action.gift || '');
      const g = s.gifts[gid];
      if (!g) return fail('Ese regalo no existe.');
      if (g.o !== null) return fail('Ese regalo ya está abierto; si quieres, róbalo.');

      const wasRegular = s.order[s.nextIdx] === pid;
      g.o = pid;
      addLog(room, 'open', `${player.name} abrió el regalo #${gid} 🎁`, now);
      s.blockedGift = null;
      s.blockedPlayer = null;
      if (wasRegular) s.nextIdx += 1;

      if (s.nextIdx >= s.order.length) {
        finishGame(room, now);
      } else {
        s.cur = s.order[s.nextIdx];
      }
      return { ok: true, room };
    }

    case 'steal': {
      if (s.stage !== 'playing') return fail('La partida no está en curso.');
      if (s.cur !== pid) return fail('No es tu turno.');
      const gid = String(action.gift || '');
      const g = s.gifts[gid];
      if (!g) return fail('Ese regalo no existe.');
      if (g.o === null) return fail('Ese regalo aún no está abierto.');
      if (g.o === pid) return fail('Ese regalo ya es tuyo.');
      if (g.s >= s.config.maxSteals) {
        return fail(
          `El regalo #${gid} está congelado 🔒: ya fue robado ${g.s} ${g.s === 1 ? 'vez' : 'veces'}.`,
        );
      }
      if (s.blockedGift === gid && s.blockedPlayer === pid) {
        return fail('No puedes recuperar de inmediato el regalo que te acaban de quitar.');
      }

      const victim = g.o;
      const victimName = playerName(room, victim);
      const wasRegular = s.order[s.nextIdx] === pid;
      g.o = pid;
      g.s += 1;
      addLog(room, 'steal', `${player.name} le robó el regalo #${gid} a ${victimName} 😈`, now);
      if (g.s >= s.config.maxSteals) {
        addLog(
          room,
          'lock',
          `El regalo #${gid} quedó congelado 🔒 (ya fue robado ${g.s} ${g.s === 1 ? 'vez' : 'veces'}).`,
          now,
        );
      }
      if (wasRegular) s.nextIdx += 1;
      s.blockedGift = gid;
      s.blockedPlayer = victim;
      s.cur = victim;
      return { ok: true, room };
    }

    case 'finalSwap': {
      if (s.stage !== 'final') return fail('No es el momento del intercambio final.');
      if (s.cur !== pid) return fail('Solo la primera persona de la ruleta puede hacer el intercambio final.');
      const target = String(action.with || '');
      if (!target || target === pid || !room.players[target]) return fail('Ese cambio no es posible.');
      const ga = giftOf(room, pid);
      const gb = giftOf(room, target);
      if (!ga || !gb) return fail('Ese cambio no es posible.');
      s.gifts[ga].o = target;
      s.gifts[gb].o = pid;
      addLog(
        room,
        'final',
        `${player.name} cambió su regalo #${ga} por el regalo #${gb} de ${playerName(room, target)} 🔄`,
        now,
      );
      s.stage = 'done';
      s.cur = null;
      addLog(room, 'system', '🎉 ¡Juego terminado! Todos tienen su regalo.', now);
      return { ok: true, room };
    }

    case 'finalKeep': {
      if (s.stage !== 'final') return fail('No es el momento del intercambio final.');
      if (s.cur !== pid) return fail('Solo la primera persona de la ruleta puede tomar esta decisión.');
      const ga = giftOf(room, pid);
      addLog(room, 'final', `${player.name} decidió quedarse con su regalo #${ga ?? '?'} 🎁`, now);
      s.stage = 'done';
      s.cur = null;
      addLog(room, 'system', '🎉 ¡Juego terminado! Todos tienen su regalo.', now);
      return { ok: true, room };
    }

    case 'close': {
      // Cierra la sala para todos: la app borra la sala de la base de datos.
      if (pid !== host) return fail('Solo el anfitrión ★ puede cerrar la sala.');
      if (s.stage !== 'done') return fail('Solo se puede cerrar la sala cuando el juego terminó.');
      return { ok: true, room, closed: true };
    }

    case 'reset': {
      if (pid !== host) return fail('Solo el anfitrión ★ puede reiniciar la partida.');
      if (s.stage !== 'done') return fail('Solo se puede reiniciar cuando el juego terminó.');
      const keep = { ...s.config, spinNonce: s.spinNonce };
      room.state = freshState(keep);
      return { ok: true, room };
    }

    default:
      return fail('Acción desconocida.');
  }
}

/** Estados de un regalo abierto: quién lo tiene, si está congelado o bloqueado para el jugador actual. */
export function stealStatus(room, gid, forPid) {
  const s = room.state;
  const g = s.gifts[gid];
  if (!g || g.o === null) return { opened: false };
  const frozen = g.s >= s.config.maxSteals;
  const blocked = s.blockedGift === gid && s.blockedPlayer === forPid;
  const mine = g.o === forPid;
  const canSteal = s.stage === 'playing' && s.cur === forPid && !mine && !frozen && !blocked;
  return { opened: true, owner: g.o, steals: g.s, frozen, blocked, mine, canSteal };
}
