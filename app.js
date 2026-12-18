// Amigo Secreto Robado — aplicación estática (GitHub Pages) con Firebase Realtime Database.
// Toda la lógica del juego vive en ./game.js; aquí está la conexión con Firebase y la interfaz.

import { firebaseConfig as bakedConfig } from './firebase-config.js';
import {
  normalizeRoom,
  serializeRoom,
  joinInRoom,
  applyAction,
  hostOf,
  sortedPlayers,
  playerName,
  giftOf,
  stealStatus,
  normalizeRoomCode,
  normalizeName,
  validPid,
  newPid,
  MIN_PLAYERS,
} from './game.js';

const SDK_VERSION = '10.12.2';
const SDK_BASE = `https://www.gstatic.com/firebasejs/${SDK_VERSION}`;
const CFG_KEY = 'asr:firebaseConfig';
const pidKey = (sala) => `asr:pid:${sala}`;
const nameKey = (sala) => `asr:name:${sala}`;
const VIEWS = ['view-loading', 'view-setup', 'view-join', 'view-lobby', 'view-game'];
const WHEEL_COLORS = ['#ffd166', '#ff8fa3', '#7ae7c7', '#b39dff', '#7cd6ff', '#ffb86b', '#f6a6ff', '#c8f07a'];
const AVATAR_HUES = [42, 340, 165, 262, 200, 18, 300, 95];

const $ = (id) => document.getElementById(id);

const S = {
  // Firebase
  app: null,
  db: null,
  fb: null, // funciones del SDK
  roomRef: null,
  presenceRef: null,
  unsubRoom: null,
  unsubConn: null,
  connected: false,
  presenceActive: false,
  // Sesión
  sala: 'AMIGOS',
  pid: '',
  name: '',
  joined: false,
  joining: false,
  // Datos en vivo
  room: null,
  lastSpinNonce: null,
  prevStage: null,
  overlayOpen: false,
  actionLock: false,
  leaving: false,
  closedByMe: false,
  spinTimers: [],
  confettiRaf: 0,
};

// ---------------------------------------------------------------------------
// Utilidades de DOM (sin innerHTML para texto de usuarios)
// ---------------------------------------------------------------------------

function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k === 'style') Object.assign(node.style, v);
    else if (k in node) node[k] = v;
    else node.setAttribute(k, v === true ? '' : String(v));
  }
  const add = (child) => {
    if (child == null || child === false) return;
    if (Array.isArray(child)) child.forEach(add);
    else node.append(child.nodeType ? child : document.createTextNode(String(child)));
  };
  children.forEach(add);
  return node;
}

function showOnly(id) {
  for (const v of VIEWS) $(v).classList.toggle('hidden', v !== id);
}

function initials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts[0][0] + (parts[1]?.[0] || '')).toUpperCase();
}

function avatarFor(name, seed, extraClass = '') {
  const src = String(seed || name || '?');
  let hash = 0;
  for (let i = 0; i < src.length; i++) hash = (hash * 31 + src.charCodeAt(i)) >>> 0;
  const hue = AVATAR_HUES[hash % AVATAR_HUES.length];
  return h(
    'span',
    {
      class: 'avatar' + (extraClass ? ' ' + extraClass : ''),
      'aria-hidden': 'true',
      style: { background: `linear-gradient(140deg, hsl(${hue} 92% 78%), hsl(${(hue + 22) % 360} 85% 62%))` },
      text: initials(name),
    },
  );
}

function toast(message, type = 'info') {
  const root = $('toast-root');
  const node = h('div', {
    class: 'toast' + (type === 'error' ? ' is-error' : type === 'ok' ? ' is-ok' : ''),
    role: type === 'error' ? 'alert' : 'status',
    text: message,
  });
  root.append(node);
  while (root.children.length > 3) root.firstElementChild.remove();
  setTimeout(
    () => {
      node.style.transition = 'opacity .25s ease';
      node.style.opacity = '0';
      setTimeout(() => node.remove(), 260);
    },
    type === 'error' ? 4500 : 2800,
  );
}

async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.left = '0';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function friendlyFirebaseError(err) {
  const code = String(err?.code || '');
  const msg = String(err?.message || err || '');
  const all = code + ' ' + msg;
  if (all.includes('PERMISSION_DENIED') || all.includes('permission_denied')) {
    return 'Firebase rechazó la operación (PERMISSION_DENIED). Revisa las reglas de Realtime Database (están en el README).';
  }
  if (/api-key|apiKey|invalid-api-key/i.test(all)) {
    return 'La configuración de Firebase no es válida (apiKey). Revisa firebase-config.js.';
  }
  if (/network|offline|unavailable|timeout|failed to fetch|XMLHttpRequest/i.test(all)) {
    return 'Sin conexión con la base de datos. Revisa tu internet e inténtalo de nuevo.';
  }
  return 'Hubo un problema con la base de datos: ' + (msg || 'error desconocido');
}

// ---------------------------------------------------------------------------
// Configuración de Firebase
// ---------------------------------------------------------------------------

function cleanConfig(cfg) {
  if (!cfg || typeof cfg !== 'object') return null;
  const out = {
    apiKey: String(cfg.apiKey || '').trim(),
    authDomain: String(cfg.authDomain || '').trim(),
    databaseURL: String(cfg.databaseURL || '').trim().replace(/\/+$/, ''),
    projectId: String(cfg.projectId || '').trim(),
    storageBucket: String(cfg.storageBucket || '').trim(),
    messagingSenderId: String(cfg.messagingSenderId || '').trim(),
    appId: String(cfg.appId || '').trim(),
  };
  if (!out.apiKey) return null;
  if (!out.databaseURL && out.projectId) {
    out.databaseURL = `https://${out.projectId}-default-rtdb.firebaseio.com`;
  }
  if (!/^https:\/\/[^\s]+$/i.test(out.databaseURL)) return null;
  return out;
}

function getActiveConfig() {
  const baked = cleanConfig(bakedConfig);
  if (baked) return baked;
  try {
    const saved = JSON.parse(localStorage.getItem(CFG_KEY) || 'null');
    return cleanConfig(saved);
  } catch {
    return null;
  }
}

function parsePastedConfig(text) {
  const raw = String(text || '').trim();
  if (!raw) return { ok: false, error: 'Pega la configuración de Firebase.' };
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    return { ok: false, error: 'No encontré un objeto { … }. Copia el firebaseConfig completo.' };
  }
  const objText = raw.slice(start, end + 1);
  let parsed = null;
  try {
    parsed = JSON.parse(objText);
  } catch {
    try {
      // El fragmento de Firebase usa comillas simples o claves sin comillas; es texto pegado por el propietario.
      parsed = new Function('"use strict"; return (' + objText + ');')();
    } catch {
      return { ok: false, error: 'No se pudo leer la configuración. Revisa que esté completa y con llaves { }.' };
    }
  }
  const cfg = cleanConfig(parsed);
  if (!cfg) {
    return {
      ok: false,
      error: 'Faltan datos: necesito al menos "apiKey" y "databaseURL" (o "projectId") del firebaseConfig.',
    };
  }
  return { ok: true, config: cfg };
}

function showSetupView(message = '') {
  showOnly('view-setup');
  const msg = $('setup-msg');
  msg.textContent = message;
  msg.className = 'form-msg' + (message ? ' is-error' : '');
}

function showLoadError(message) {
  const view = $('view-loading');
  view.replaceChildren(
    h('div', { class: 'setup-panel panel', style: { textAlign: 'center' } },
      h('p', { class: 'eyebrow', text: 'Vaya…' }),
      h('h2', { class: 'setup-title', text: 'No se pudo iniciar el juego' }),
      h('p', { class: 'muted', text: message, style: { marginBottom: '16px' } }),
      h('button', { class: 'btn btn-primary btn-lg', type: 'button', text: 'Reintentar', onclick: () => location.reload() }),
    ),
  );
  showOnly('view-loading');
}

async function initCloud() {
  const config = getActiveConfig();
  if (!config) {
    showSetupView();
    return false;
  }
  try {
    const [appMod, dbMod] = await Promise.all([
      import(`${SDK_BASE}/firebase-app.js`),
      import(`${SDK_BASE}/firebase-database.js`),
    ]);
    S.fb = dbMod;
    S.app = appMod.initializeApp(config);
    S.db = dbMod.getDatabase(S.app);
    return true;
  } catch (err) {
    console.error(err);
    const hint = /fetch|import|module|network/i.test(String(err?.message || err))
      ? 'No se pudo cargar Firebase desde internet. Revisa tu conexión y vuelve a intentar.'
      : friendlyFirebaseError(err);
    showLoadError(hint);
    return false;
  }
}

// ---------------------------------------------------------------------------
// Entrar a la sala y presencia
// ---------------------------------------------------------------------------

function setJoinMsg(text, cls = '') {
  const msg = $('join-msg');
  msg.textContent = text || '';
  msg.className = 'form-msg' + (cls ? ' ' + cls : '');
}

function setJoinBusy(busy, text = 'Entrando…') {
  $('join-submit').disabled = busy;
  $('join-submit-text').textContent = busy ? text : 'Entrar a la sala';
}

function updateUrlRoom(sala) {
  try {
    const url = new URL(location.href);
    url.searchParams.set('sala', sala);
    history.replaceState(null, '', url);
  } catch {}
}

function setConn(state) {
  const node = $('conn-status');
  node.dataset.state = state;
  $('conn-text').textContent = state === 'on' ? 'En línea' : state === 'reconnecting' ? 'Reconectando…' : 'Sin conexión';
}

function showJoinView({ info = '', error = '' } = {}) {
  detachRoom();
  $('topbar-room').hidden = true;
  showOnly('view-join');
  $('join-room').value = S.sala;
  if (!$('join-name').value) {
    $('join-name').value = localStorage.getItem(nameKey(S.sala)) || '';
  }
  setJoinMsg(error || info, error ? 'is-error' : info ? 'is-info' : '');
  setJoinBusy(false);
}

async function doJoin(sala, pid, name) {
  const { ref, runTransaction } = S.fb;
  const targetRef = ref(S.db, `salas/${sala}`);
  let failure = null;
  let outcome = null;
  try {
    const { committed } = await runTransaction(targetRef, (current) => {
      failure = null;
      outcome = null;
      const room = normalizeRoom(current);
      const res = joinInRoom(room, { pid, name, now: Date.now() });
      if (!res.ok) {
        failure = res.error;
        return undefined; // aborta la transacción
      }
      outcome = res;
      return serializeRoom(res.room);
    });
    if (!committed || failure || !outcome) {
      setJoinMsg(failure || 'No se pudo entrar a la sala. Inténtalo de nuevo.', 'is-error');
      return false;
    }
  } catch (err) {
    console.error(err);
    setJoinMsg(friendlyFirebaseError(err), 'is-error');
    return false;
  }

  S.sala = sala;
  S.pid = outcome.pid;
  S.name = outcome.name;
  S.joined = true;
  S.leaving = false;
  localStorage.setItem(pidKey(sala), S.pid);
  localStorage.setItem(nameKey(sala), S.name);
  updateUrlRoom(sala);
  $('join-room').value = sala;
  setJoinMsg('');
  openRoomStream();
  return true;
}

function cleanupPresence() {
  S.presenceActive = false;
  const pRef = S.presenceRef;
  S.presenceRef = null;
  if (!pRef || !S.fb) return;
  const { onDisconnect, runTransaction } = S.fb;
  try {
    onDisconnect(pRef).cancel().catch(() => {});
  } catch {}
  try {
    // Si quedó un nodo "online" fantasma (sin nombre), lo borramos.
    runTransaction(pRef, (cur) => (cur === true ? null : undefined)).catch(() => {});
  } catch {}
}

function ensurePresence() {
  if (!S.connected || !S.joined || !S.room || !S.room.players[S.pid] || S.presenceActive) return;
  const { ref, set, onDisconnect } = S.fb;
  S.presenceActive = true;
  const pRef = ref(S.db, `salas/${S.sala}/players/${S.pid}/online`);
  S.presenceRef = pRef;
  onDisconnect(pRef)
    .set(false)
    .then(() => {
      if (!S.connected || !S.joined || !S.room || !S.room.players[S.pid]) {
        S.presenceActive = false;
        return undefined;
      }
      return set(pRef, true);
    })
    .catch(() => {
      S.presenceActive = false;
    });
}

function clearSpinTimers() {
  for (const t of S.spinTimers) clearTimeout(t);
  S.spinTimers = [];
}

function closeSpinOverlay() {
  clearSpinTimers();
  S.overlayOpen = false;
  $('spin-overlay').classList.add('hidden');
}

function detachRoom() {
  if (S.unsubRoom) { try { S.unsubRoom(); } catch {} }
  if (S.unsubConn) { try { S.unsubConn(); } catch {} }
  S.unsubRoom = null;
  S.unsubConn = null;
  S.roomRef = null;
  cleanupPresence();
  closeSpinOverlay();
  S.room = null;
  S.joined = false;
  S.connected = false;
  S.lastSpinNonce = null;
  S.prevStage = null;
}

function openRoomStream() {
  detachRoomKeepingSession();
  const { ref, onValue } = S.fb;
  S.roomRef = ref(S.db, `salas/${S.sala}`);
  S.joined = true;
  S.unsubRoom = onValue(
    S.roomRef,
    (snap) => onRoomValue(snap),
    (err) => {
      console.error(err);
      setConn('offline');
      toast(friendlyFirebaseError(err), 'error');
    },
  );
  S.unsubConn = onValue(ref(S.db, '.info/connected'), (snap) => {
    S.connected = snap.val() === true;
    if (!S.connected) {
      S.presenceActive = false;
      if (S.joined) setConn('reconnecting');
      return;
    }
    if (S.joined) setConn('on');
    ensurePresence();
  });
}

// Igual que detachRoom pero sin borrar la sesión (se usa al reconectar listeners).
function detachRoomKeepingSession() {
  if (S.unsubRoom) { try { S.unsubRoom(); } catch {} }
  if (S.unsubConn) { try { S.unsubConn(); } catch {} }
  S.unsubRoom = null;
  S.unsubConn = null;
  S.roomRef = null;
  cleanupPresence();
  closeSpinOverlay();
  S.room = null;
  S.lastSpinNonce = null;
  S.prevStage = null;
  S.connected = false;
}

function handleRemoved(message) {
  const wasJoined = S.joined;
  detachRoom();
  S.leaving = false;
  S.closedByMe = false;
  S.actionLock = false;
  $('topbar-room').hidden = true;
  showJoinView({ info: wasJoined ? message : '' });
}

function onRoomValue(snap) {
  const raw = snap.val();
  const room = normalizeRoom(raw);
  if (!room.players[S.pid]) {
    let message;
    if (S.closedByMe) message = 'Cerraste la sala. Todos salieron.';
    else if (S.leaving) message = 'Saliste de la sala.';
    else if (raw === null) message = 'La sala se cerró. Si quieres, crea una nueva entrando con tu nombre.';
    else message = 'Ya no estás en esta sala. Vuelve a entrar.';
    handleRemoved(message);
    return;
  }
  S.room = room;
  S.leaving = false;
  S.joined = true;
  if (S.connected) ensurePresence();
  render();
}

// ---------------------------------------------------------------------------
// Acciones (transacciones atómicas sobre la sala)
// ---------------------------------------------------------------------------

async function sendAction(type, payload = {}) {
  if (S.actionLock || !S.joined || !S.roomRef) return;
  S.actionLock = true;
  const { runTransaction, ref, remove } = S.fb;
  let failure = null;
  let result = null;
  const leaves = type === 'leave' || type === 'close';
  if (leaves) S.leaving = true;
  try {
    const { committed } = await runTransaction(S.roomRef, (current) => {
      failure = null;
      result = null;
      const base = normalizeRoom(current);
      const outcome = applyAction(base, S.pid, { type, ...payload }, Date.now());
      if (!outcome.ok) {
        failure = outcome.error;
        return undefined;
      }
      result = outcome;
      return serializeRoom(outcome.room);
    });

    if (!committed || failure || !result) {
      if (leaves) S.leaving = false;
      toast(failure || 'No se pudo completar la jugada. Inténtalo de nuevo.', 'error');
      return;
    }

    if (type === 'leave') {
      const remaining = result.room ? Object.keys(result.room.players).length : 0;
      if (remaining === 0) {
        try { await remove(S.roomRef); } catch {}
      }
      toast('Saliste de la sala.', 'info');
    }

    if (type === 'close') {
      // La partida terminó y el anfitrión cierra la sala: se borra para todos.
      S.closedByMe = true;
      try { await remove(S.roomRef); } catch {}
      toast('Cerraste la sala. Todos salieron.', 'ok');
    }

    if (type === 'kick' && payload.target) {
      try { await remove(ref(S.db, `salas/${S.sala}/players/${payload.target}/online`)); } catch {}
    }
  } catch (err) {
    console.error(err);
    if (leaves) S.leaving = false;
    S.closedByMe = false;
    toast(friendlyFirebaseError(err), 'error');
  } finally {
    // Pequeña espera para que llegue la actualización en vivo y no se dupliquen toques.
    setTimeout(() => { S.actionLock = false; }, 140);
  }
}

// ---------------------------------------------------------------------------
// Render principal
// ---------------------------------------------------------------------------

function render() {
  const room = S.room;
  if (!room || !S.joined) return;
  const s = room.state;
  const host = hostOf(room);

  $('topbar-room').hidden = false;
  $('room-chip').textContent = `Sala ${S.sala}`;

  if (s.stage === 'lobby') {
    showOnly('view-lobby');
    renderLobby(room, host);
  } else {
    showOnly('view-game');
    renderGame(room, host);
  }

  maybeRunSpin(room);

  if (s.stage === 'done' && S.prevStage && S.prevStage !== 'done') fireConfetti();
  S.prevStage = s.stage;
}

function shareUrl() {
  return `${location.origin}${location.pathname}?sala=${encodeURIComponent(S.sala)}`;
}

function refreshShareUrl() {
  const input = $('share-url');
  const url = shareUrl();
  if (input.value !== url) input.value = url;
}

async function copyShareLink() {
  const url = shareUrl();
  const copied = await copyText(url);
  if (copied) {
    toast('¡Enlace copiado! Compártelo con tus amigos 🎉', 'ok');
  } else {
    const input = $('share-url');
    if (input) {
      input.focus();
      input.select();
    }
    toast('No se pudo copiar solo. Mantén pulsado el enlace del recuadro para copiarlo.', 'error');
  }
}

// ---------------------------------------------------------------------------
// Sala de espera
// ---------------------------------------------------------------------------

function renderLobby(room, host) {
  const me = S.pid;
  const isHost = host === me;
  const s = room.state;
  const players = sortedPlayers(room);
  const n = players.length;
  const hostName = playerName(room, host);

  $('lobby-count').textContent = `${n} ${n === 1 ? 'jugador' : 'jugadores'}`;

  const list = $('lobby-players');
  list.replaceChildren();
  for (const p of players) {
    const self = p.id === me;
    list.append(
      h('li', { class: 'player' + (p.online ? '' : ' is-off') },
        avatarFor(p.name, p.id),
        h('div', { class: 'player-info' },
          h('span', { class: 'player-name', text: p.name }),
          p.id === host ? h('span', { class: 'tag tag-host', text: '★ Anfitrión' }) : null,
          self ? h('span', { class: 'tag tag-you', text: 'Tú' }) : null,
          !p.online ? h('span', { class: 'tag tag-off', text: 'sin conexión' }) : null,
        ),
        isHost && !self
          ? h('button', {
              class: 'kick-btn',
              type: 'button',
              dataset: { act: 'kick', target: p.id },
              'aria-label': `Quitar a ${p.name} de la sala`,
              title: 'Quitar de la sala',
              text: '✕',
            })
          : null,
      ),
    );
  }

  refreshShareUrl();

  // Reglas
  const max = s.config.maxSteals;
  for (const btn of $('cfg-steals').querySelectorAll('button[data-steals]')) {
    btn.setAttribute('aria-pressed', Number(btn.dataset.steals) === max ? 'true' : 'false');
    btn.disabled = !isHost;
  }
  $('cfg-steals-desc').textContent = `Cada regalo se puede robar hasta ${max} ${max === 1 ? 'vez' : 'veces'}; después queda congelado 🔒 y ya nadie puede quitárselo.`;
  $('cfg-final').checked = s.config.finalSwap;
  $('cfg-final').disabled = !isHost;
  $('cfg-owner-note').textContent = isHost
    ? 'Tú eres el anfitrión ★: puedes ajustar las reglas antes de empezar.'
    : `Solo ${hostName} (anfitrión ★) puede cambiar las reglas.`;

  // Regalos
  const preview = $('gift-preview');
  preview.replaceChildren();
  if (n > 0) {
    preview.append(h('span', { text: `Se jugará con ${n} ${n === 1 ? 'regalo' : 'regalos'}:` }));
    for (let i = 1; i <= n; i++) preview.append(h('span', { class: 'gift-chip', text: String(i) }));
    preview.append(h('p', { class: 'hint', text: `Numera los regalos físicos del 1 al ${n} antes de empezar.` }));
  }

  // Botón de inicio
  const startBtn = $('btn-start');
  const enough = n >= MIN_PLAYERS;
  startBtn.disabled = !isHost || !enough;
  startBtn.textContent = isHost ? '🎡 Girar la ruleta y empezar' : `⏳ Esperando a ${hostName}…`;
  const note = $('start-note');
  if (!enough) {
    const falta = MIN_PLAYERS - n;
    note.textContent = `Faltan ${falta} ${falta === 1 ? 'jugador' : 'jugadores'} para poder empezar (mínimo ${MIN_PLAYERS}). Comparte el enlace.`;
  } else if (isHost) {
    note.textContent = 'La ruleta definirá el orden de turnos al azar. ¡Todos lo verán en vivo!';
  } else {
    note.textContent = `${hostName} iniciará la partida cuando estén listos.`;
  }
}

// ---------------------------------------------------------------------------
// Juego
// ---------------------------------------------------------------------------

function chip(cls, text) {
  return h('span', { class: 'gift-status ' + cls, text });
}

function renderGame(room, host) {
  const s = room.state;
  const me = S.pid;
  const byId = Object.fromEntries(sortedPlayers(room).map((p) => [p.id, p]));

  renderTurnBanner(room, host, byId);

  const hint = $('gifts-hint');
  if (s.stage === 'playing') {
    hint.textContent = `Abre uno sin abrir o roba uno abierto (máx. ${s.config.maxSteals} ${s.config.maxSteals === 1 ? 'robo' : 'robos'} por regalo).`;
  } else if (s.stage === 'final') {
    hint.textContent = 'Intercambio final: decide quien salió 1º en la ruleta.';
  } else {
    hint.textContent = 'Resultado final 🎉';
  }

  renderGifts(room, byId, me);
  renderMyCard(room, me);
  renderFinalCard(room, byId, me);
  renderOrder(room, host, byId, me);
  renderLog(room);
}

function renderTurnBanner(room, host, byId) {
  const s = room.state;
  const me = S.pid;
  const banner = $('turn-banner');
  banner.className = 'turn-banner';
  banner.replaceChildren();

  if (s.stage === 'playing') {
    const curP = byId[s.cur];
    const curName = curP?.name || 'alguien';
    const mine = s.cur === me;
    let sub;
    if (mine) {
      sub = s.blockedGift
        ? `Te acaban de robar el regalo #${s.blockedGift}. Abre uno nuevo o roba otro (ese no puedes recuperarlo ahora).`
        : 'Elige un regalo sin abrir o róbale uno abierto a alguien. Los regalos congelados 🔒 ya no se pueden robar.';
    } else if (curP && !curP.online) {
      sub = `${curName} está desconectado/a. El juego continúa cuando vuelva a conectarse.`;
    } else {
      sub = 'Espera a que elija…';
    }
    if (mine) banner.classList.add('turn-banner--me');
    banner.append(
      h('div', { class: 'turn-row' },
        avatarFor(curName, s.cur, 'turn-avatar'),
        h('div', { class: 'turn-text' },
          h('p', { class: 'turn-kicker', text: mine ? '¡Es tu turno!' : 'Turno' }),
          h('h2', { class: 'turn-title', text: mine ? `Te toca a ti, ${curName}` : `Turno de ${curName}` }),
          h('p', { class: 'turn-sub', text: sub }),
        ),
      ),
    );
    return;
  }

  if (s.stage === 'final') {
    const decider = s.order[0];
    const name = byId[decider]?.name || 'alguien';
    const mine = decider === me;
    banner.classList.add(mine ? 'turn-banner--me' : 'turn-banner--done');
    banner.append(
      h('div', { class: 'turn-row' },
        avatarFor(name, decider, 'turn-avatar'),
        h('div', { class: 'turn-text' },
          h('p', { class: 'turn-kicker', text: 'Intercambio final' }),
          h('h2', {
            class: 'turn-title',
            text: mine ? '¡Te toca decidir a ti!' : `${name} puede cambiar su regalo`,
          }),
          h('p', {
            class: 'turn-sub',
            text: mine
              ? 'Toca el regalo de otro jugador para cambiarlo por el tuyo, o quédate con el tuyo.'
              : `Esperando la decisión de ${name}…`,
          }),
        ),
      ),
    );
    if (mine) {
      banner.append(
        h('div', { class: 'turn-actions' },
          h('button', { class: 'btn btn-primary', type: 'button', dataset: { act: 'finalKeep' }, text: 'Quedarme con mi regalo 🎁' }),
        ),
      );
    }
    return;
  }

  // stage === 'done'
  banner.classList.add('turn-banner--done');
  const entries = Object.entries(s.gifts).sort((a, b) => b[1].s - a[1].s);
  const top = entries[0];
  let resumen = 'Nadie se animó a robar… ¡qué tranquilidad!';
  if (top && top[1].s > 0) {
    resumen = `El regalo más robado fue el #${top[0]} (${top[1].s} ${top[1].s === 1 ? 'robo' : 'robos'}).`;
  }
  const isHost = host === me;
  banner.append(
    h('div', { class: 'turn-row' },
      h('span', { class: 'my-ico', 'aria-hidden': 'true', text: '🎉' }),
      h('div', { class: 'turn-text' },
        h('p', { class: 'turn-kicker', text: 'Fin del juego' }),
        h('h2', { class: 'turn-title', text: '¡Todos tienen su regalo!' }),
        h('p', { class: 'turn-sub', text: resumen }),
      ),
    ),
    isHost
      ? h('div', { class: 'turn-actions' },
          h('button', { class: 'btn btn-primary', type: 'button', dataset: { act: 'reset' }, text: '🔁 Jugar otra vez' }),
          h('button', { class: 'btn btn-ghost', type: 'button', dataset: { act: 'close' }, text: '🚪 Cerrar sala' }),
        )
      : h('p', { class: 'hint', text: `Esperando a que ${playerName(room, host)} reinicie la partida o cierre la sala…` }),
  );
}

function renderGifts(room, byId, me) {
  const s = room.state;
  const wrap = $('gifts');
  wrap.replaceChildren();
  const gids = Object.keys(s.gifts).sort((a, b) => Number(a) - Number(b));
  if (!gids.length) {
    wrap.append(h('p', { class: 'hint', text: 'Aún no hay regalos.' }));
    return;
  }
  for (const gid of gids) wrap.append(buildGiftCard(room, gid, byId, me));
}

function buildGiftCard(room, gid, byId, me) {
  const s = room.state;
  const g = s.gifts[gid];
  const max = s.config.maxSteals;

  // Regalo sin abrir
  if (g.o === null) {
    const canOpen = s.stage === 'playing' && s.cur === me;
    const props = { class: 'gift gift--closed' + (canOpen ? ' is-actionable' : '') };
    if (canOpen) {
      props.type = 'button';
      props.dataset = { act: 'open', gift: gid };
      props['aria-label'] = `Abrir el regalo número ${gid}`;
    }
    return h(canOpen ? 'button' : 'div', props,
      h('span', { class: 'gift-wrap', 'aria-hidden': 'true', text: '🎁' }),
      h('span', { class: 'gift-num', text: `#${gid}` }),
      h('span', { class: 'gift-caption', text: 'Sin abrir' }),
      canOpen ? h('span', { class: 'gift-cta', text: '✨ Abrir regalo' }) : null,
    );
  }

  // Regalo abierto
  const owner = byId[g.o] || { id: g.o, name: 'Alguien', online: false };
  const st = stealStatus(room, gid, me);
  let actionable = null;
  let cta = null;
  let statusNode = null;

  if (s.stage === 'playing') {
    if (st.canSteal) {
      actionable = 'steal';
      cta = h('span', { class: 'gift-cta gift-cta--steal', text: '😈 Robar' });
    } else if (st.mine) {
      statusNode = chip('gift-status--mine', '🎁 Tu regalo');
    } else if (st.frozen) {
      statusNode = chip('gift-status--lock', '🔒 Congelado');
    } else if (st.blocked) {
      statusNode = chip('gift-status--block', '🚫 Recién robado');
    }
  } else if (s.stage === 'final') {
    const decider = s.cur === me;
    if (decider && !st.mine) {
      actionable = 'swap';
      cta = h('span', { class: 'gift-cta gift-cta--swap', text: '🔄 Cambiar' });
    } else if (st.mine) {
      statusNode = chip('gift-status--mine', '🎁 Tu regalo');
    } else if (owner.id === s.order[0]) {
      statusNode = chip('gift-status--turn', '👑 Puede cambiarlo');
    }
  } else if (s.stage === 'done') {
    if (st.mine) statusNode = chip('gift-status--mine', '🎁 Tu regalo');
  }

  const cls =
    'gift gift--open' +
    (st.mine ? ' gift--mine' : '') +
    (st.frozen ? ' gift--frozen' : '') +
    (s.stage === 'final' && s.cur === me ? ' gift--decider' : '') +
    (actionable ? ' is-actionable' : '');
  const props = { class: cls };
  if (actionable === 'steal') {
    props.type = 'button';
    props.dataset = { act: 'steal', gift: gid };
    props['aria-label'] = `Robar el regalo número ${gid} a ${owner.name}`;
  } else if (actionable === 'swap') {
    props.type = 'button';
    props.dataset = { act: 'finalSwap', with: owner.id };
    props['aria-label'] = `Cambiar tu regalo por el regalo número ${gid} de ${owner.name}`;
  }

  return h(actionable ? 'button' : 'div', props,
    h('div', { class: 'gift-top' },
      h('span', { class: 'gift-num', text: `#${gid}` }),
      h('span', { class: 'chip-soft', text: `Robos ${g.s}/${max}` }),
    ),
    h('div', { class: 'gift-owner' },
      avatarFor(owner.name, owner.id, 'avatar-sm'),
      h('span', { class: 'name', text: owner.name }),
    ),
    h('div', { class: 'steal-dots', 'aria-label': `Robado ${g.s} de ${max} veces` },
      ...Array.from({ length: max }, (_, i) => h('span', { class: 'dot' + (i < g.s ? ' is-on' : '') })),
      h('span', { text: g.s === 0 ? 'Sin robos' : g.s >= max ? 'Congelado' : 'Robado' }),
    ),
    cta,
    statusNode,
  );
}

function renderMyCard(room, me) {
  const s = room.state;
  const gid = giftOf(room, me);
  const card = $('my-card');
  card.replaceChildren();
  let value;
  let note;
  let ico = '🎁';

  if (gid) {
    const g = s.gifts[gid];
    const frozen = g.s >= s.config.maxSteals;
    value = `Regalo #${gid}`;
    if (s.stage === 'playing') {
      note = frozen
        ? 'Congelado 🔒: ya no te lo pueden robar.'
        : g.s > 0
          ? `Lo han robado ${g.s} ${g.s === 1 ? 'vez' : 'veces'}. Aún pueden quitártelo.`
          : 'Ya es tuyo, pero aún pueden robártelo.';
    } else if (s.stage === 'final') {
      note = s.cur === me ? 'Puedes cambiarlo por otro o quedártelo.' : 'Esperando el intercambio final.';
    } else {
      note = '¡Es tuyo al final! 🎉';
    }
  } else {
    ico = '❔';
    value = 'Aún sin regalo';
    note = s.cur === me ? '¡Es tu turno! Abre uno o roba.' : 'Espera tu turno para abrir o robar.';
  }

  card.append(
    h('div', { class: 'my-ico', 'aria-hidden': 'true', text: ico }),
    h('div', { class: 'my-info' },
      h('span', { class: 'my-label', text: 'Tu regalo' }),
      h('span', { class: 'my-value', text: value }),
      h('span', { class: 'my-note', text: note }),
    ),
  );
}

function renderOrder(room, host, byId, me) {
  const s = room.state;
  const ol = $('order-list');
  ol.replaceChildren();
  s.order.forEach((pid, i) => {
    const p = byId[pid];
    if (!p) return;
    const gid = giftOf(room, pid);
    const active = s.cur === pid && (s.stage === 'playing' || s.stage === 'final');
    let right;
    if (s.stage === 'done') {
      right = h('span', { class: 'order-gift', text: gid ? `#${gid}` : '—' });
    } else if (active) {
      right = h('span', { class: 'order-gift is-turn', text: s.stage === 'final' ? '🔄 Decide' : '● Turno' });
    } else if (gid) {
      right = h('span', { class: 'order-gift', text: `#${gid}` });
    } else {
      right = h('span', { class: 'order-gift is-off', text: '—' });
    }
    const suffix = (pid === host ? ' ★' : '') + (pid === me ? ' (tú)' : '');
    ol.append(
      h('li', { class: 'order-item' + (active ? ' is-active' : '') + (p.online ? '' : ' is-out') },
        h('span', { class: 'order-pos', text: String(i + 1) }),
        h('span', { class: 'order-name', text: p.name + suffix }),
        right,
      ),
    );
  });
}

// Recuento para conectar los regalos físicos de la mesa con lo que dice la página.
// Se muestra en el intercambio final (estado actual) y al terminar (lista definitiva).
function renderFinalCard(room, byId, me) {
  const s = room.state;
  const card = $('final-card');
  const done = s.stage === 'done';
  const show = done || s.stage === 'final';
  card.classList.toggle('hidden', !show);
  card.replaceChildren();
  if (!show) return;

  const rows = Object.entries(s.gifts)
    .map(([gid, g]) => ({ gid, owner: g.o }))
    .sort((a, b) => Number(a.gid) - Number(b.gid));

  const list = h('ul', { class: 'final-list' });
  for (const { gid, owner } of rows) {
    const ownerName = owner ? byId[owner]?.name || 'Alguien' : 'Sin abrir';
    const mine = owner === me;
    list.append(
      h('li', { class: 'final-row' + (mine ? ' is-me' : '') },
        h('span', { class: 'final-gift', text: `#${gid}` }),
        h('span', { class: 'final-arrow', 'aria-hidden': 'true', text: '→' }),
        h('span', { class: 'final-owner', text: ownerName + (mine ? ' (tú)' : '') }),
      ),
    );
  }

  card.append(
    h('h3', { text: done ? '📋 Recuento final' : '📋 Recuento actual' }),
    list,
    h('p', {
      class: 'hint',
      text: done
        ? 'Revisa la mesa: cada regalo físico debe estar en manos de su dueño según esta lista. Si algo no coincide, corrígelo antes de abrirlos.'
        : 'Así están los regalos ahora. El recuento definitivo aparece al cerrar el intercambio final.',
    }),
  );
}

function renderLog(room) {
  const ul = $('log-list');
  ul.replaceChildren();
  const entries = [...room.state.log].reverse().slice(0, 14);
  if (!entries.length) {
    ul.append(h('li', { class: 'empty', text: 'Aún no hay jugadas.' }));
    return;
  }
  for (const e of entries) {
    ul.append(
      h('li', { class: 'log-item k-' + e.kind },
        h('span', { class: 'log-dot', 'aria-hidden': 'true' }),
        h('span', { text: e.text }),
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Ruleta
// ---------------------------------------------------------------------------

function wheelColors(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    let color = WHEEL_COLORS[i % WHEEL_COLORS.length];
    if (i === n - 1 && n > 1 && color === out[0]) {
      color = WHEEL_COLORS[(i + 1) % WHEEL_COLORS.length];
    }
    out.push(color);
  }
  return out;
}

function buildWheel(wheel, names) {
  const n = Math.max(1, names.length);
  const seg = 360 / n;
  const colors = wheelColors(n);
  const stops = colors
    .map((c, i) => `${c} ${(i * seg).toFixed(3)}deg ${((i + 1) * seg).toFixed(3)}deg`)
    .join(', ');
  wheel.style.background = `conic-gradient(from 0deg, ${stops})`;
  wheel.replaceChildren();

  const size = wheel.clientWidth || 300;
  const arc = (2 * Math.PI * size * 0.34) / n;
  const fontPx = n <= 5 ? 15 : n <= 8 ? 13 : n <= 10 ? 12 : n <= 14 ? 10 : 9;
  const maxW = Math.round(Math.max(26, Math.min(92, arc * 0.95)));

  names.forEach((name, i) => {
    const mid = i * seg + seg / 2;
    const label = h('span', {
      class: 'wheel-label',
      text: name,
      style: {
        fontSize: fontPx + 'px',
        maxWidth: maxW + 'px',
        transform: `translate(-50%, -50%) rotate(${mid}deg) translateY(calc(var(--wheel-size) * -0.34)) rotate(${-mid}deg)`,
      },
    });
    wheel.append(label);
  });
}

function maybeRunSpin(room) {
  const s = room.state;
  const nonce = s.spinNonce || 0;
  if (S.lastSpinNonce === null) {
    S.lastSpinNonce = nonce;
    return;
  }
  if (nonce > S.lastSpinNonce) {
    S.lastSpinNonce = nonce;
    if (s.stage === 'playing' && !S.overlayOpen) runSpin(room);
  }
}

function runSpin(room) {
  const s = room.state;
  const overlay = $('spin-overlay');
  const wheel = $('wheel');

  S.overlayOpen = true;
  clearSpinTimers();
  overlay.classList.remove('hidden');
  $('spin-result').classList.add('hidden');
  $('spin-order').replaceChildren();
  $('spin-title').textContent = 'La ruleta está girando…';
  wheel.style.transition = 'none';
  wheel.style.transform = 'rotate(0deg)';

  // Esperamos un frame para que la ruleta ya tenga tamaño en pantalla.
  requestAnimationFrame(() => {
    if (!S.overlayOpen) return;
    const names = s.order.map((id) => playerName(room, id));
    buildWheel(wheel, names);
    void wheel.offsetWidth;

    const n = Math.max(1, names.length);
    const seg = 360 / n;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const turns = reduce ? 1 : 6;
    const duration = reduce ? 450 : 4200;
    const jitter = (Math.random() - 0.5) * seg * 0.5;
    // Deja el puntero (arriba) dentro del segmento 0, que es el primer jugador del orden.
    const target = 360 * turns - seg / 2 + jitter;

    requestAnimationFrame(() => {
      if (!S.overlayOpen) return;
      wheel.style.transition = `transform ${duration}ms cubic-bezier(0.12, 0.68, 0.14, 1)`;
      wheel.style.transform = `rotate(${target}deg)`;
    });

    S.spinTimers.push(setTimeout(() => revealSpin(room), duration + 220));
    S.spinTimers.push(setTimeout(() => closeSpinOverlay(), duration + 220 + 7000));
  });
}

function revealSpin(room) {
  if (!S.overlayOpen) return;
  const s = room.state;
  $('spin-title').textContent = '¡Este es el orden!';
  const list = $('spin-order');
  list.replaceChildren();
  s.order.forEach((pid, i) => {
    list.append(
      h('li', { class: i === 0 ? 'is-first' : '' },
        h('span', { class: 'num', text: String(i + 1) }),
        h('span', { text: playerName(room, pid) }),
      ),
    );
  });
  $('spin-result').classList.remove('hidden');
}

// ---------------------------------------------------------------------------
// Confeti
// ---------------------------------------------------------------------------

function fireConfetti() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const canvas = $('confetti');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = window.innerWidth;
  const H = window.innerHeight;
  canvas.width = Math.floor(W * dpr);
  canvas.height = Math.floor(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const colors = ['#ffd166', '#ff6b81', '#5ee6c0', '#b39dff', '#7cd6ff', '#ffb86b'];
  const parts = Array.from({ length: 150 }, () => ({
    x: Math.random() * W,
    y: -30 - Math.random() * H * 0.5,
    vx: (Math.random() - 0.5) * 1.6,
    vy: 2.2 + Math.random() * 3.2,
    w: 6 + Math.random() * 6,
    h: 9 + Math.random() * 8,
    rot: Math.random() * Math.PI,
    vr: (Math.random() - 0.5) * 0.28,
    sway: Math.random() * Math.PI * 2,
    color: colors[Math.floor(Math.random() * colors.length)],
  }));

  if (S.confettiRaf) cancelAnimationFrame(S.confettiRaf);
  const start = performance.now();
  const frame = (now) => {
    const elapsed = now - start;
    ctx.clearRect(0, 0, W, H);
    const alpha = elapsed > 4200 ? Math.max(0, 1 - (elapsed - 4200) / 1300) : 1;
    for (const p of parts) {
      p.x += p.vx + Math.sin(elapsed / 480 + p.sway) * 0.9;
      p.y += p.vy;
      p.rot += p.vr;
      if (p.y > H + 30) {
        p.y = -25;
        p.x = Math.random() * W;
      }
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    }
    if (elapsed < 5600) {
      S.confettiRaf = requestAnimationFrame(frame);
    } else {
      ctx.clearRect(0, 0, W, H);
      S.confettiRaf = 0;
    }
  };
  S.confettiRaf = requestAnimationFrame(frame);
}

// ---------------------------------------------------------------------------
// Etiquetas numeradas para los regalos físicos (se imprimen con window.print)
// ---------------------------------------------------------------------------

function printLabels() {
  const room = S.room;
  if (!room) return;
  const n = sortedPlayers(room).length;
  if (!n) {
    toast('Aún no hay jugadores: no sé cuántos regalos numerar.', 'error');
    return;
  }
  const sheet = $('print-sheet');
  const grid = h('div', { class: 'print-grid' });
  for (let i = 1; i <= n; i++) {
    grid.append(
      h('div', { class: 'print-tag' },
        h('span', { class: 't', text: 'Regalo' }),
        h('span', { class: 'n', text: String(i) }),
        h('span', { class: 'r', text: `Sala ${S.sala}` }),
      ),
    );
  }
  sheet.replaceChildren(
    h('div', { class: 'print-head' },
      h('p', { class: 'print-title', text: '🎁 Amigo Secreto Robado' }),
      h('p', { class: 'print-sub', text: `Etiquetas para la mesa · Sala ${S.sala}` }),
      h('p', {
        class: 'print-help',
        text: `Recorta y pega un número en cada regalo envuelto (del 1 al ${n}). Ese número es el que usarán en la página para abrir, robar o congelar cada regalo.`,
      }),
    ),
    grid,
  );
  // Damos un instante para que el navegador pinte la hoja antes de abrir el diálogo.
  setTimeout(() => {
    try {
      window.print();
    } catch {}
  }, 60);
}

// ---------------------------------------------------------------------------
// Eventos de la interfaz
// ---------------------------------------------------------------------------

function bindStaticEvents() {
  // Formulario de entrada
  $('join-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (S.joining) return;
    const name = normalizeName($('join-name').value);
    const sala = normalizeRoomCode($('join-room').value) || 'AMIGOS';
    if (!name) {
      setJoinMsg('Escribe tu nombre para entrar.', 'is-error');
      $('join-name').focus();
      return;
    }
    $('join-room').value = sala;
    $('join-name').value = name;
    const saved = localStorage.getItem(pidKey(sala));
    const pid = saved && validPid(saved) ? saved : newPid();
    S.joining = true;
    setJoinBusy(true, 'Entrando…');
    setJoinMsg('');
    await doJoin(sala, pid, name);
    S.joining = false;
    if (!S.joined) setJoinBusy(false);
  });

  // Configuración de Firebase (si firebase-config.js está vacío)
  $('setup-save').addEventListener('click', () => {
    const parsed = parsePastedConfig($('setup-config').value);
    const msg = $('setup-msg');
    if (!parsed.ok) {
      msg.textContent = parsed.error;
      msg.className = 'form-msg is-error';
      return;
    }
    try {
      localStorage.setItem(CFG_KEY, JSON.stringify(parsed.config));
    } catch {}
    location.reload();
  });

  // Sala de espera
  $('btn-start').addEventListener('click', () => sendAction('start'));
  $('btn-print').addEventListener('click', printLabels);
  $('btn-leave').addEventListener('click', () => sendAction('leave'));
  $('share-copy').addEventListener('click', copyShareLink);
  $('btn-share').addEventListener('click', copyShareLink);

  $('cfg-final').addEventListener('change', (e) => {
    const room = S.room;
    if (!room || room.state.config.maxSteals == null) return;
    sendAction('config', {
      maxSteals: room.state.config.maxSteals,
      finalSwap: !!e.target.checked,
    });
  });

  $('view-lobby').addEventListener('click', (e) => {
    const kick = e.target.closest('[data-act="kick"]');
    if (kick) {
      sendAction('kick', { target: kick.dataset.target });
      return;
    }
    const seg = e.target.closest('#cfg-steals button[data-steals]');
    if (seg && !seg.disabled) {
      const room = S.room;
      if (!room) return;
      sendAction('config', {
        maxSteals: Number(seg.dataset.steals),
        finalSwap: !!room.state.config.finalSwap,
      });
    }
  });

  // Juego
  $('view-game').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'open') sendAction('open', { gift: btn.dataset.gift });
    else if (act === 'steal') sendAction('steal', { gift: btn.dataset.gift });
    else if (act === 'finalSwap') sendAction('finalSwap', { with: btn.dataset.with });
    else if (act === 'finalKeep') sendAction('finalKeep');
    else if (act === 'reset') sendAction('reset');
    else if (act === 'close') {
      const ok = window.confirm(
        '¿Cerrar la sala para todos?\n\nSe borra la partida y cada quien tendrá que volver a entrar con el enlace o el código.',
      );
      if (ok) sendAction('close');
    }
  });

  // Ruleta
  $('spin-continue').addEventListener('click', () => closeSpinOverlay());
  $('spin-overlay').addEventListener('click', (e) => {
    if (e.target === $('spin-overlay') && !$('spin-result').classList.contains('hidden')) {
      closeSpinOverlay();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && S.overlayOpen && !$('spin-result').classList.contains('hidden')) {
      closeSpinOverlay();
    }
  });
}

// ---------------------------------------------------------------------------
// Arranque
// ---------------------------------------------------------------------------

async function start() {
  const params = new URLSearchParams(location.search);
  S.sala = normalizeRoomCode(params.get('sala')) || 'AMIGOS';
  bindStaticEvents();

  const ready = await initCloud();
  if (!ready) return;

  $('join-room').value = S.sala;
  const savedPid = localStorage.getItem(pidKey(S.sala));
  const savedName = localStorage.getItem(nameKey(S.sala));
  if (savedPid && validPid(savedPid) && savedName) {
    // Intento silencioso de volver a la sala (recarga, reconexión, misma sesión).
    $('join-name').value = savedName;
    S.joining = true;
    setJoinBusy(true, 'Conectando…');
    const ok = await doJoin(S.sala, savedPid, savedName);
    S.joining = false;
    if (!ok) {
      // Si el nombre quedó en uso por otro, dejamos el formulario listo con el mensaje.
      showJoinView({ error: $('join-msg').textContent });
    }
  } else {
    showJoinView();
  }
}

start().catch((err) => {
  console.error(err);
  showLoadError(friendlyFirebaseError(err));
});

