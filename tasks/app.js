// Family Hub · phone page for the kids' tasks. Reads and writes the same
// Firestore data the Family Hub screen syncs with, so changes show up there
// within a second or two (and the kids' check-offs show up here).
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import { getFirestore, collection, doc, onSnapshot, setDoc, deleteDoc, deleteField } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import { firebaseConfig } from './config.js';
import { createTv } from './tv.js';

const EMOJIS = ['🪥', '🛏️', '👕', '🎒', '📚', '✏️', '🎹', '🎻', '⚽', '🏊', '🧹', '🧺', '🍽️', '🐶', '🐱', '🌱', '🗑️', '🚿', '🦷', '💊',
  '🥣', '🍎', '💧', '📖', '🧮', 'π', '🔬', '🎨', '🧩', '💻', '📝', '🏃', '🚲', '🧘', '😴', '🙏', '💌', '🛁', '🧦', '⭐', '🎯'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const $app = document.getElementById('app');

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const uid = () => Math.random().toString(36).slice(2, 10);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Same rules as the Family Hub screen.
function appliesOn(t, date) {
  const r = t.repeat || { type: 'daily' }; const dow = date.getDay();
  switch (r.type) {
    case 'once': return r.date === ymd(date);
    case 'weekdays': return dow >= 1 && dow <= 5;
    case 'weekends': return dow === 0 || dow === 6;
    case 'days': return (r.days || []).includes(dow);
    default: return true;
  }
}
// A time written in a task's name, in English or Korean: "Read for 20 minutes",
// "Piano 1 hr 30 min", "피아노 20분", "수학 1시간 반", "한 시간", "삼십 분".
// Korean number words count only as whole words, so "구분하기" isn't 9 minutes.
const KO_DIGITS = '일이삼사오육칠팔구';
const KO_NATIVE = { 한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5 };
const TIME_NUM = '(?:(\\d+(?:\\.\\d+)?)|(?:^|[^가-힣])([이삼사오육칠팔구]?십[일이삼사오육칠팔구]?|한|두|세|네|다섯))';
const HOURS_RE = new RegExp(`${TIME_NUM}\\s*(?:(?:h|hr|hrs|hour|hours)\\b|시간(\\s*반)?)`, 'i');
const MINS_RE = new RegExp(`${TIME_NUM}\\s*(?:(?:m|min|mins|minute|minutes)\\b|분)`, 'i');
function timeNumber(digits, word) {
  if (digits) return Number(digits);
  if (word in KO_NATIVE) return KO_NATIVE[word];
  const [tens, ones] = word.split('십'); // 삼십오 -> 35
  return (tens ? KO_DIGITS.indexOf(tens) + 1 : 1) * 10 + (ones ? KO_DIGITS.indexOf(ones) + 1 : 0);
}
function minutesInName(title) {
  const hr = HOURS_RE.exec(title || ''); const mn = MINS_RE.exec(title || '');
  const hours = hr ? timeNumber(hr[1], hr[2]) + (hr[3] ? 0.5 : 0) : 0;
  return Math.round(hours * 60 + (mn ? timeNumber(mn[1], mn[2]) : 0));
}

// Time goal: set on the task, or read from its name (see above).
function requiredMinutes(t) {
  if (t.minutes != null) return Number(t.minutes) || 0;
  return minutesInName(t.title);
}
const timerMs = (tm) => (tm?.ms || 0) + (tm?.since ? Math.max(0, Date.now() - tm.since) : 0);
const mins = (ms) => Math.floor(ms / 60000);

function repeatLabel(r) {
  switch (r?.type) {
    case 'once': return 'Just this day';
    case 'weekdays': return 'School days';
    case 'weekends': return 'Weekends';
    case 'days': return (r.days || []).map((d) => DAYS[d]).join(', ');
    default: return 'Every day';
  }
}

let toastTimer;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.className = 'show';
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.className = ''; }, 2600);
}

const state = { user: null, kids: [], tasks: [], done: {}, timers: {}, slots: {}, date: new Date(), unsubs: [], unsubDone: null, unsubTimers: null, unsubSlots: null, denied: false,
  view: (() => { try { return localStorage.getItem('phone-view') || 'list'; } catch { return 'list'; } })() };

function friendlyError(e) {
  if (e?.code === 'permission-denied') return 'denied';
  return e?.message || String(e);
}

// ---------- sign in ----------
function renderSignIn(msg = '') {
  $app.innerHTML = `<div class="center"><div class="box">
    <div style="font-size:3rem">✅</div>
    <h1 style="margin:.2em 0">Kids' Tasks</h1>
    <p class="muted">See and add Amelia and Claire's tasks on the Family Hub screen.</p>
    ${msg ? `<p style="color:var(--danger)">${esc(msg)}</p>` : ''}
    <button class="big" id="signin">Sign in with Google</button>
  </div></div>`;
  document.getElementById('signin').onclick = async () => {
    try { await signInWithPopup(auth, new GoogleAuthProvider()); } catch (e) {
      if (e.code !== 'auth/popup-closed-by-user') renderSignIn(e.code === 'auth/popup-blocked' ? 'Your browser blocked the sign-in window. Allow pop-ups for this site, or open this page in Safari.' : (e.message || String(e)));
    }
  };
}

function renderDenied() {
  $app.innerHTML = `<div class="center"><div class="box">
    <div style="font-size:3rem">🔒</div>
    <h1 style="margin:.2em 0">Not allowed yet</h1>
    <p class="muted">${esc(state.user?.email)} isn't on the list. On the Family Hub screen, open Settings → Phone access to tasks and add it under "Google accounts allowed".</p>
    <button class="big" id="out">Use a different account</button>
  </div></div>`;
  document.getElementById('out').onclick = () => signOut(auth);
}

// ---------- live data ----------
function stopListening() {
  for (const u of state.unsubs) u();
  state.unsubs = [];
  if (state.unsubDone) { state.unsubDone(); state.unsubDone = null; }
  if (state.unsubTimers) { state.unsubTimers(); state.unsubTimers = null; }
  if (state.unsubSlots) { state.unsubSlots(); state.unsubSlots = null; }
}

function onErr(e) {
  if (friendlyError(e) === 'denied') { state.denied = true; stopListening(); renderDenied(); } else toast(friendlyError(e));
}

function listen() {
  stopListening();
  state.denied = false;
  state.unsubs.push(onSnapshot(doc(db, 'meta/kids'), (s) => { state.kids = s.data()?.kids || []; render(); }, onErr));
  state.unsubs.push(onSnapshot(collection(db, 'tasks'), (s) => { state.tasks = s.docs.map((d) => ({ ...d.data(), id: d.id })); render(); }, onErr));
  listenDone();
}

function listenDone() {
  if (state.unsubDone) state.unsubDone();
  const key = ymd(state.date);
  state.unsubDone = onSnapshot(doc(db, `done/${key}`), (s) => { state.done = { [key]: s.data() || {} }; render(); }, onErr);
  if (state.unsubTimers) state.unsubTimers();
  // Timer progress is extra: if it can't be read (older Family Hub version), just leave it out.
  state.unsubTimers = onSnapshot(doc(db, `timers/${key}`), (s) => { state.timers = { [key]: s.data() || {} }; render(); }, () => { state.timers = {}; });
  // Times the kids planned in the Family Hub calendar view (older versions don't have them).
  if (state.unsubSlots) state.unsubSlots();
  state.unsubSlots = onSnapshot(doc(db, `slots/${key}`), (s) => { state.slots = { [key]: s.data() || {} }; render(); }, () => { state.slots = {}; });
}

// ---------- calendar view: the day as a timeline, one column per child ----------
const ROW = 22; // px per 15 minutes
const hm = (m) => { const h = Math.floor(m / 60); return `${((h + 11) % 12) + 1}:${pad(m % 60)}${h < 12 ? 'am' : 'pm'}`; };
const minuteOf = (ms) => { const d = new Date(ms); return d.getHours() * 60 + d.getMinutes(); };
const blockMinutes = (t) => Math.max(15, Math.ceil((requiredMinutes(t) || 30) / 15) * 15); // no timer: 30 minutes

// Where a task sits and what to say about it (planned, started, or what really happened).
function placed(t, key) {
  const start = state.slots[key]?.[t.id];
  if (start == null) return null;
  const tm = state.timers[key]?.[t.id];
  const doneAt = state.done[key]?.[t.id];
  const endAt = doneAt ? (tm?.finishedAt || doneAt) : null;
  let end = start + blockMinutes(t); let label = hm(start);
  if (tm?.startedAt && endAt) { end = Math.max(minuteOf(endAt), start + 15); label = `${hm(minuteOf(tm.startedAt))}–${hm(minuteOf(endAt))}`; }
  else if (tm?.startedAt) label = `Started ${hm(minuteOf(tm.startedAt))}`;
  else if (doneAt) label = `Done ${hm(minuteOf(doneAt))}`;
  return { start, end, label, done: !!doneAt };
}

function calendarHtml(key) {
  const weekend = [0, 6].includes(state.date.getDay());
  let from = weekend ? 9 * 60 : 15 * 60; let to = 21 * 60 + 30; // 9:30pm, as on the screen (no-school days need the screen's calendar)
  const cols = state.kids.map((k) => {
    const list = state.tasks.filter((t) => t.kidId === k.id && appliesOn(t, state.date)).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const blocks = []; const waiting = [];
    for (const t of list) { const p = placed(t, key); if (p) blocks.push({ t, ...p }); else waiting.push(t); }
    for (const b of blocks) { from = Math.min(from, Math.floor(b.start / 60) * 60); to = Math.max(to, Math.ceil(b.end / 30) * 30); }
    return { k, blocks, waiting };
  });
  const y = (m) => ((m - from) / 15) * ROW;
  const hours = []; for (let m = from; m <= to; m += 60) hours.push(`<div class="cal-hour" style="top:${y(m)}px"><span>${hm(m).replace(':00', '')}</span></div>`);
  const now = new Date(); const nowM = now.getHours() * 60 + now.getMinutes();
  const nowLine = ymd(now) === key && nowM > from && nowM < to ? `<div class="cal-now" style="top:${y(nowM)}px"></div>` : '';
  const body = cols.map((c, i) => c.blocks.map((b) => `<div class="cal-task ${b.done ? 'done' : ''} ${y(b.end) - y(b.start) < ROW * 2 ? 'short' : ''}" style="--kc:${esc(c.k.color)};top:${y(b.start)}px;height:${Math.max(ROW - 2, y(b.end) - y(b.start) - 2)}px;left:calc(44px + (100% - 48px) * ${i / cols.length});width:calc((100% - 48px) / ${cols.length} - 4px)">
      <b>${esc(b.t.emoji || '⭐')} ${esc(b.t.title)}</b><small>${esc(b.label)}</small></div>`).join('')).join('');
  const names = cols.map((c) => `<span style="--kc:${esc(c.k.color)}">${esc(c.k.name)}</span>`).join('');
  const waiting = cols.filter((c) => c.waiting.length).map((c) => `<div class="cal-wait" style="--kc:${esc(c.k.color)}"><b>${esc(c.k.name)}, not planned yet:</b> ${c.waiting.map((t) => `${esc(t.emoji || '⭐')} ${esc(t.title)}`).join(', ')}</div>`).join('');
  return `<section class="cal">
      <div class="cal-names">${names}</div>
      <div class="cal-grid" style="height:${y(to) + 8}px">${hours.join('')}${nowLine}${body}</div>
      ${waiting}
      <p class="muted" style="font-size:.8rem;margin:.6em 0 0">The girls plan their times on the Family Hub screen (Tasks → Calendar).</p>
    </section>`;
}

// Keep running timers' minutes fresh.
setInterval(() => { if (Object.values(state.timers).some((m) => Object.values(m).some((tm) => tm?.since))) render(); }, 20000);

function timerLabel(t, key, isDone) {
  const need = requiredMinutes(t);
  if (!need) return '';
  const tm = state.timers[key]?.[t.id];
  const ms = timerMs(tm);
  if (isDone) return ms ? ` · ⏱ Did ${mins(ms)} min` : ` · ⏱ ${need} min`;
  return ` · ⏱ ${mins(ms)} of ${need} min${tm?.since ? ' (running)' : ''}`;
}

// ---------- TV view (tv.js) ----------
const tv = createTv({
  getToken: () => state.user.getIdToken(),
  getDate: () => state.date,
  setDate: (d) => goTo(d),
  getKids: () => state.kids,
  rerender: () => { if (state.view === 'tv') render(); },
  toast, esc,
});
// The girls keep earning while the phone is in a pocket: ask again when the page comes back.
document.addEventListener('visibilitychange', () => { if (!document.hidden && state.user && !state.denied && state.view === 'tv') tv.load(); });

const sameWeek = (a, b) => { const mon = (d) => ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7))); return mon(a) === mon(b); };
// Moves to a day. TV is only given for days that have come.
function goTo(date) {
  const from = state.date;
  state.date = state.view === 'tv' && ymd(date) > ymd(new Date()) ? new Date() : date;
  listenDone();
  if (state.view === 'tv' && !sameWeek(from, state.date)) tv.load(); else render();
}

// ---------- main view ----------
function render() {
  if (state.denied || !state.user) return;
  const key = ymd(state.date);
  const today = ymd(new Date()) === key;
  const done = state.done[key] || {};
  const heading = today ? 'Today' : state.date.toLocaleDateString([], { weekday: 'long' });
  const sub = state.date.toLocaleDateString([], { weekday: today ? 'long' : undefined, month: 'long', day: 'numeric' });
  const kidsHtml = state.kids.map((k) => {
    const list = state.tasks.filter((t) => t.kidId === k.id && appliesOn(t, state.date)).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const n = list.filter((t) => done[t.id]).length;
    return `<section class="kid" style="--kc:${esc(k.color)}">
      <div class="kid-head">${/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(k.avatar || '') ? `<img class="av" alt="" src="${k.avatar}">` : `<span class="em">${esc(k.emoji)}</span>`}<span class="nm">${esc(k.name)}</span><span class="ct">${n}/${list.length}</span></div>
      ${list.length ? list.map((t) => `<div class="task ${done[t.id] ? 'done' : ''} ${t.byKid ? 'mine' : ''}">
          <button class="tap" data-toggle="${esc(t.id)}"><span class="em">${esc(t.emoji || '⭐')}</span>
            <span class="tt">${esc(t.title)}<small>${esc(repeatLabel(t.repeat))}${esc(timerLabel(t, key, !!done[t.id]))}</small></span>
            <span class="chk">${done[t.id] ? '✓' : ''}</span></button>
          <button class="edit" data-edit="${esc(t.id)}" aria-label="Edit">✎</button>
        </div>`).join('') : '<div class="empty">No tasks on this day.</div>'}
      <button class="add" data-add="${esc(k.id)}">＋ Add task for ${esc(k.name)}</button>
    </section>`;
  }).join('');
  $app.innerHTML = `<header>
      <div class="grow"><h1>${esc(heading)}</h1><small>${esc(sub)}</small></div>
      <button class="nav" id="prev" aria-label="Previous day">‹</button>
      <button class="pill" id="today">Today</button>
      <button class="nav" id="next" aria-label="Next day" ${state.view === 'tv' && today ? 'disabled' : ''}>›</button>
    </header>
    <div class="views"><button class="chip ${state.view === 'list' ? 'on' : ''}" data-view="list">List</button><button class="chip ${state.view === 'calendar' ? 'on' : ''}" data-view="calendar">Calendar</button><button class="chip ${state.view === 'tv' ? 'on' : ''}" data-view="tv">📺 TV</button></div>
    <main>${state.view === 'tv' ? tv.html() : !state.kids.length ? '<div class="empty">Waiting for the Family Hub screen to connect…</div>' : state.view === 'calendar' ? calendarHtml(key) : kidsHtml}
      <p class="muted" style="text-align:center;font-size:.85rem">Signed in as ${esc(state.user.email)} · <a href="#" id="out" style="color:inherit">Sign out</a></p>
    </main>`;
  const shift = (n) => goTo(new Date(state.date.getFullYear(), state.date.getMonth(), state.date.getDate() + n));
  document.getElementById('prev').onclick = () => shift(-1);
  document.getElementById('next').onclick = () => shift(1);
  document.getElementById('today').onclick = () => goTo(new Date());
  document.getElementById('out').onclick = (e) => { e.preventDefault(); signOut(auth); };
  for (const b of $app.querySelectorAll('[data-view]')) b.onclick = () => { state.view = b.dataset.view; try { localStorage.setItem('phone-view', state.view); } catch { /* ignore */ } if (state.view === 'tv') { goTo(state.date); tv.load(); } else render(); };
  if (state.view === 'tv') tv.wire($app);
  for (const b of $app.querySelectorAll('[data-toggle]')) b.onclick = () => toggle(b.dataset.toggle);
  for (const b of $app.querySelectorAll('[data-edit]')) b.onclick = () => editTask(state.tasks.find((t) => t.id === b.dataset.edit));
  for (const b of $app.querySelectorAll('[data-add]')) b.onclick = () => editTask(null, b.dataset.add);
}

async function toggle(taskId) {
  const key = ymd(state.date);
  const isDone = !!state.done[key]?.[taskId];
  try { await setDoc(doc(db, `done/${key}`), { [taskId]: isDone ? deleteField() : Date.now() }, { merge: true }); } catch (e) { onErr(e); }
}

// ---------- add / edit sheet ----------
function editTask(task, kidId) {
  const t = task ? JSON.parse(JSON.stringify(task)) : { id: uid(), kidId, title: '', emoji: '⭐', repeat: { type: 'daily' } };
  const who = new Set([t.kidId]); // one or more children; each gets a copy
  const bg = document.createElement('div');
  bg.className = 'sheet-bg';
  const close = () => bg.remove();
  bg.onclick = (e) => { if (e.target === bg) close(); };
  const draw = () => {
    const r = t.repeat;
    bg.innerHTML = `<div class="sheet">
      <h2>${task ? 'Edit task' : 'New task'}</h2>
      <label class="f">Task</label><input class="in" id="title" maxlength="60" placeholder="e.g. Brush teeth" value="${esc(t.title)}">
      <label class="f">Who ${task ? '(another child gets a copy)' : '(pick one or more)'}</label><div class="chips">${state.kids.map((k) => `<button class="chip ${who.has(k.id) ? 'on' : ''}" data-kid="${esc(k.id)}">${esc(k.emoji)} ${esc(k.name)}</button>`).join('')}</div>
      <label class="f">When</label><div class="chips">${[['daily', 'Every day'], ['weekdays', 'School days'], ['weekends', 'Weekends'], ['days', 'Pick days'], ['once', 'One day']].map(([v, l]) => `<button class="chip ${r.type === v ? 'on' : ''}" data-rep="${v}">${l}</button>`).join('')}</div>
      ${r.type === 'days' ? `<div class="chips" style="margin-top:6px">${DAYS.map((d, i) => `<button class="chip ${(r.days || []).includes(i) ? 'on' : ''}" data-day="${i}">${d}</button>`).join('')}</div>` : ''}
      ${r.type === 'once' ? `<input class="in" type="date" id="date" style="margin-top:6px" value="${esc(r.date || ymd(state.date))}">` : ''}
      <label class="f">Picture</label><div class="emojis">${EMOJIS.map((e) => `<button class="${t.emoji === e ? 'on' : ''}" data-emoji="${e}">${e}</button>`).join('')}</div>
      <div class="acts">${task ? '<button class="danger" id="del">Delete</button>' : ''}<button id="cancel">Cancel</button><button class="primary" id="save">Save</button></div>
    </div>`;
    const title = bg.querySelector('#title');
    title.oninput = () => { t.title = title.value; };
    for (const b of bg.querySelectorAll('[data-kid]')) b.onclick = () => { const id = b.dataset.kid; if (who.has(id)) { if (who.size > 1) who.delete(id); } else who.add(id); draw(); };
    for (const b of bg.querySelectorAll('[data-rep]')) b.onclick = () => { t.repeat = { type: b.dataset.rep, days: t.repeat.days || [state.date.getDay()], date: t.repeat.date || ymd(state.date) }; draw(); };
    for (const b of bg.querySelectorAll('[data-day]')) b.onclick = () => { const s = new Set(t.repeat.days || []); const i = +b.dataset.day; if (s.has(i)) s.delete(i); else s.add(i); t.repeat.days = [...s].sort(); draw(); };
    for (const b of bg.querySelectorAll('[data-emoji]')) b.onclick = () => { t.emoji = b.dataset.emoji; draw(); };
    const date = bg.querySelector('#date'); if (date) date.onchange = () => { t.repeat.date = date.value; };
    bg.querySelector('#cancel').onclick = close;
    bg.querySelector('#save').onclick = async () => {
      t.title = title.value.trim();
      if (!t.title) { title.focus(); toast('Type what the task is first.'); return; }
      const rep = { type: t.repeat.type };
      if (rep.type === 'days') rep.days = t.repeat.days || [];
      if (rep.type === 'once') rep.date = t.repeat.date || ymd(state.date);
      t.repeat = rep;
      const kids = state.kids.map((k) => k.id).filter((id) => who.has(id));
      const nextOrder = (kidId) => Math.max(-1, ...state.tasks.filter((x) => x.kidId === kidId).map((x) => x.order ?? 0)) + 1;
      const writes = [];
      let rest = kids;
      if (task) { // the edited task stays with its child if still picked, otherwise it moves
        const keep = kids.includes(task.kidId) ? task.kidId : kids[0];
        writes.push({ ...t, kidId: keep });
        rest = kids.filter((id) => id !== keep);
      }
      for (const kidId of rest) writes.push({ ...t, id: uid(), kidId, order: nextOrder(kidId) });
      try {
        await Promise.all(writes.map((w) => setDoc(doc(db, `tasks/${w.id}`), JSON.parse(JSON.stringify(w)))));
        close();
        toast(kids.length > 1 ? `Added for ${kids.map((id) => state.kids.find((k) => k.id === id)?.name).join(' and ')}` : (task ? 'Saved' : 'Added'));
      } catch (e) { onErr(e); }
    };
    const del = bg.querySelector('#del');
    if (del) del.onclick = async () => {
      if (!confirm(`Delete "${t.title}"?`)) return;
      try { await deleteDoc(doc(db, `tasks/${t.id}`)); close(); toast('Deleted'); } catch (e) { onErr(e); }
    };
  };
  draw();
  document.body.append(bg);
  if (!task) setTimeout(() => bg.querySelector('#title')?.focus(), 50);
}

onAuthStateChanged(auth, (user) => {
  state.user = user;
  tv.reset();
  if (!user) { stopListening(); renderSignIn(); return; }
  $app.innerHTML = '<div class="center"><div class="box muted">Loading tasks…</div></div>';
  listen();
  if (state.view === 'tv') tv.load();
});
