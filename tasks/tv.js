// Family Hub · phone page, TV view: the parents' controls for the girls' TV time.
// Phone only: the wall app doesn't use this file.
//
// The minutes and every rule live in Yoonies Academy (src/lib/tvTime.ts there).
// This page only shows what its /api/tv sends back and asks it for changes, signed
// in with the same Family Hub account; the Academy checks that account against the
// "Google accounts allowed" list in Family Hub's Settings.
const API = 'https://yoonies-academy.vercel.app/api/tv';
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromYmd = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const plus = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const mondayOf = (d) => plus(d, -((d.getDay() + 6) % 7));
const short = (d) => d.toLocaleDateString([], { month: 'short', day: 'numeric' });
const weekLabel = (monday) => `${short(monday)} – ${short(plus(monday, 6))}`;

// getToken: the signed-in account's Family Hub token. rerender: draws the page again.
export function createTv({ getToken, getDate, setDate, getKids, rerender, toast, esc }) {
  const tv = { week: null, error: '', loading: false, busy: '', open: new Set(), ask: 0 };

  async function call(options, query = '') {
    const res = await fetch(API + query, { ...options, headers: { ...(options?.headers || {}), authorization: `Bearer ${await getToken()}` } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'The Academy did not answer. Try again.');
    return data;
  }
  const friendly = (e) => (e instanceof TypeError ? 'No connection. Try again.' : e.message);

  // Loads the week of the day on screen. An answer for a week already left is dropped.
  async function load() {
    const ask = ++tv.ask;
    tv.loading = true; tv.error = '';
    if (tv.week && tv.week.monday !== ymd(mondayOf(getDate()))) tv.week = null;
    rerender();
    try {
      const week = await call({}, `?day=${ymd(getDate())}`);
      if (ask === tv.ask) tv.week = week;
    } catch (e) { if (ask === tv.ask) tv.error = friendly(e); }
    if (ask === tv.ask) { tv.loading = false; rerender(); }
  }

  // One change at a time, so two quick taps can't cross.
  async function change(body, done) {
    if (tv.busy) return false;
    tv.busy = body.kidId + (body.activity || body.id || body.action);
    rerender();
    let ok = false;
    try {
      const res = await call({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      if (tv.week?.monday === res.monday) tv.week = { ...tv.week, kids: tv.week.kids.map((k) => (k.id === res.kid.id ? res.kid : k)) };
      ok = true;
      toast(done);
    } catch (e) { toast(friendly(e)); }
    tv.busy = '';
    rerender();
    return ok;
  }

  const looks = (kid) => { // the girl's color and picture on Family Hub, by name
    const hub = getKids().find((k) => k.name.trim().toLowerCase() === kid.name.trim().toLowerCase());
    const img = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(hub?.avatar || '');
    return { color: hub?.color || 'var(--accent)', face: img ? `<img class="av" alt="" src="${hub.avatar}">` : `<span class="em">${esc(hub?.emoji || kid.avatar)}</span>` };
  };

  const table = (kid, rows) => `<table class="tv-table">${rows.map((r) => `<tr class="${r.zero ? 'zero' : ''}"><td><b>${esc(r.label)}</b><small>${esc(r.detail)}</small></td><td class="n">${esc(r.minutes)}</td>
      <td class="x">${r.extraId ? `<button data-tv-undo="${esc(r.extraId)}" data-kid="${esc(kid.id)}" aria-label="Take back: ${esc(r.detail)}">✕</button>` : ''}</td></tr>`).join('')}</table>`;

  function kidHtml(kid, day) {
    const { color, face } = looks(kid);
    const buttons = kid.buttons.map((b) => {
      const on = b.days.includes(day);
      const full = !on && b.perWeek !== undefined && b.days.length >= b.perWeek;
      const note = on ? `✓ +${b.minutes} min given` : full ? `${b.perWeek} of ${b.perWeek} this week` : `+${b.minutes} min`;
      return `<button class="tv-give ${on ? 'on' : ''}" aria-pressed="${on}" data-tv-give="${esc(b.id)}" data-kid="${esc(kid.id)}" ${full || tv.busy ? 'disabled' : ''}><span>${esc(b.emoji)} ${esc(b.label)}</span><small>${esc(note)}</small></button>`;
    }).join('');
    const fold = (id, title, body) => `<details data-tv-fold="${esc(kid.id + id)}" ${tv.open.has(kid.id + id) ? 'open' : ''}><summary>${title}</summary>${body}</details>`;
    return `<section class="kid" style="--kc:${esc(color)}">
      <div class="kid-head">${face}<span class="nm">${esc(kid.name)}</span><span class="tv-total">📺 ${esc(kid.total.short)}</span></div>
      <div class="tv-bars">${kid.bars.map((b) => `<span><i><u style="width:${Math.round(b.full * 100)}%"></u></i>${esc(b.day)}</span>`).join('')}${kid.over ? `<em>+${esc(kid.over)}</em>` : ''}</div>
      <div class="tv-gives">${buttons}</div>
      <button class="add" data-tv-extra="${esc(kid.id)}" ${tv.busy ? 'disabled' : ''}>＋ Extra minutes for ${esc(kid.name)}</button>
      ${fold('how', 'How it adds up', table(kid, kid.rows))}
      ${kid.past.length ? fold('past', 'Earlier weeks', kid.past.map((w) => fold(w.week, `${esc(weekLabel(fromYmd(w.week)))}<b>${esc(w.short)}</b>`, table(kid, w.rows))).join('')) : ''}
    </section>`;
  }

  function html() {
    const date = getDate(); const day = ymd(date); const monday = mondayOf(date); const today = ymd(new Date());
    const chips = DAYS.map((_, i) => plus(monday, i)).filter((d) => ymd(d) <= today)
      .map((d) => `<button class="chip ${ymd(d) === day ? 'on' : ''}" data-tv-day="${ymd(d)}">${DAYS[d.getDay()]} ${d.getDate()}</button>`).join('');
    const intro = `<div><div class="chips">${chips}</div><p class="muted tv-for">Giving for <b>${esc(date.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' }))}</b>. Tap again to take it back.</p></div>`;
    if (tv.week) return intro + tv.week.kids.map((k) => kidHtml(k, day)).join('');
    if (tv.error) return `${intro}<div class="empty">${esc(tv.error)}<br><button class="pill" id="tv-retry" style="margin-top:10px">Try again</button></div>`;
    return `${intro}<div class="empty">Loading TV time…</div>`;
  }

  function wire(root) {
    const on = (sel, fn) => { for (const el of root.querySelectorAll(sel)) el.onclick = () => fn(el.dataset, el); };
    const kidOf = (id) => tv.week.kids.find((k) => k.id === id);
    on('[data-tv-day]', (d) => setDate(fromYmd(d.tvDay)));
    on('#tv-retry', load);
    on('[data-tv-give]', (d) => {
      const kid = kidOf(d.kid); const b = kid.buttons.find((x) => x.id === d.tvGive); const day = ymd(getDate());
      const given = b.days.includes(day);
      change({ kidId: kid.id, day, action: given ? 'take' : 'give', activity: b.id }, given ? `Took back ${b.label} for ${kid.name}` : `+${b.minutes} min for ${kid.name}`);
    });
    on('[data-tv-extra]', (d) => extraSheet(kidOf(d.tvExtra)));
    on('[data-tv-undo]', (d) => {
      const kid = kidOf(d.kid); const row = kid.rows.find((r) => r.extraId === d.tvUndo);
      if (!confirm(`Take back ${row.minutes} min from ${kid.name} (${row.detail})?`)) return;
      change({ kidId: kid.id, day: ymd(getDate()), action: 'removeExtra', id: d.tvUndo }, `Took back ${row.minutes} min`);
    });
    for (const el of root.querySelectorAll('[data-tv-fold]')) el.ontoggle = () => { if (el.open) tv.open.add(el.dataset.tvFold); else tv.open.delete(el.dataset.tvFold); };
  }

  // A sheet, so a redraw of the page behind it can't wipe what is being typed.
  function extraSheet(kid) {
    const day = getDate();
    const bg = document.createElement('div');
    bg.className = 'sheet-bg';
    bg.innerHTML = `<div class="sheet">
      <h2>Extra minutes for ${esc(kid.name)}</h2>
      <p class="muted" style="margin:0">For ${esc(day.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' }))}</p>
      <label class="f" for="tv-min">Minutes</label>
      <div class="chips" style="margin-bottom:6px">${[5, 10, 15, 30].map((n) => `<button class="chip" data-min="${n}">${n}</button>`).join('')}</div>
      <input class="in" id="tv-min" type="number" inputmode="decimal" min="0.5" max="600" step="0.5" placeholder="Or type a number">
      <label class="f" for="tv-note">What for</label><input class="in" id="tv-note" maxlength="120" placeholder="e.g. Helped with dinner">
      <div class="acts"><button id="cancel">Cancel</button><button class="primary" id="save">Give</button></div></div>`;
    const close = () => bg.remove();
    const min = bg.querySelector('#tv-min'); const note = bg.querySelector('#tv-note'); const save = bg.querySelector('#save');
    const mark = () => { for (const b of bg.querySelectorAll('[data-min]')) b.classList.toggle('on', b.dataset.min === min.value); save.textContent = Number(min.value) > 0 ? `Give ${Number(min.value)} min` : 'Give'; };
    bg.onclick = (e) => { if (e.target === bg) close(); };
    for (const b of bg.querySelectorAll('[data-min]')) b.onclick = () => { min.value = b.dataset.min; mark(); };
    min.oninput = mark;
    bg.querySelector('#cancel').onclick = close;
    save.onclick = async () => {
      const minutes = Number(min.value);
      if (!(minutes > 0 && minutes <= 600)) { toast('How many minutes?'); min.focus(); return; }
      if (!note.value.trim()) { toast('Say what it is for.'); note.focus(); return; }
      save.disabled = true;
      if (await change({ kidId: kid.id, day: ymd(day), action: 'extra', minutes, note: note.value.trim() }, `+${minutes} min for ${kid.name}`)) close();
      save.disabled = false;
    };
    document.body.append(bg);
  }

  return { load, html, wire, reset: () => { tv.week = null; tv.error = ''; tv.ask++; } };
}
