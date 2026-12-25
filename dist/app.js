(() => {
const D = window.CAPE_DATA, MODS = D.modules;
const $ = (s, r = document) => r.querySelector(s);
const app = $('#app');
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = s => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\n/g, '<br>');

// ---------- indexes ----------
const TOPICS = [], QS = {}, TOPIC = {}, MOD = {};
MODS.forEach(m => { MOD[m.id] = m; m.topics.forEach(t => { t.mod = m; TOPICS.push(t); TOPIC[t.id] = t; t.qs.forEach(q => { q.topic = t; QS[q.id] = q; }); }); });

// ---------- persistence ----------
const KEY = 'cape.notes.v1';
let S = { q: {}, t: {}, session: null, last: null, theme: 'dark' };
try { Object.assign(S, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} };
document.documentElement.dataset.theme = S.theme;
$('#themeBtn').onclick = () => { S.theme = S.theme === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = S.theme; save(); };

const DAY = 864e5, INTERVALS = [0, 1, 3, 7, 14, 30];
function recordAnswer(qid, ok) {
  const r = S.q[qid] || { box: 0, due: 0, right: 0, wrong: 0 };
  if (ok) { r.right++; r.box = Math.min(5, r.box + 1); r.due = Date.now() + INTERVALS[r.box] * DAY; }
  else { r.wrong++; r.box = 0; r.due = Date.now(); }
  r.seen = true; S.q[qid] = r; save();
}
const topicMastery = t => t.qs.length ? t.qs.reduce((a, q) => a + ((S.q[q.id] && S.q[q.id].box) || 0) / 5, 0) / t.qs.length : 0;
const topicStarted = t => t.qs.some(q => S.q[q.id]) || (S.session && S.session.scope === t.id);
function topicStatus(t) { if (S.t[t.id] && S.t[t.id].completed) return 'done'; return topicStarted(t) ? 'progress' : 'new'; }
function modStatus(m) {
  const st = m.topics.map(topicStatus);
  if (st.every(x => x === 'done')) return 'done';
  return st.some(x => x !== 'new') ? 'progress' : 'new';
}
const modMastery = m => m.topics.reduce((a, t) => a + topicMastery(t), 0) / m.topics.length;
const LABEL = { new: 'Not started', progress: 'In progress', done: 'Completed' };
const stBadge = s => `<span class="st ${s}">${LABEL[s]}</span>`;
const dueList = () => Object.keys(S.q).filter(id => QS[id] && S.q[id].due <= Date.now());
const pct = x => Math.round(x * 100);

function updateBadge() { const n = dueList().length, b = $('#dueBadge'); b.hidden = !n; b.textContent = n; }

// ---------- router ----------
function route() {
  const h = location.hash.replace(/^#/, '') || '/';
  const [p, qs] = h.split('?'); const params = new URLSearchParams(qs || '');
  const parts = p.split('/').filter(Boolean);
  window.scrollTo(0, 0);
  updateBadge();
  if (!parts.length) return landing();
  if (parts[0] === 'm' && MOD[parts[1]]) return moduleView(MOD[parts[1]]);
  if (parts[0] === 't' && TOPIC[parts[1]]) return topicView(TOPIC[parts[1]], params.get('s'));
  if (parts[0] === 'quiz') return startQuiz(decodeURIComponent(parts.slice(1).join('/')), params.get('fresh') === '1');
  if (parts[0] === 'review') return startQuiz('review', true);
  if (parts[0] === 'summary') return summary();
  location.hash = '#/';
}
window.addEventListener('hashchange', route);
const view = html => { app.innerHTML = `<div class="view">${html}</div>`; requestAnimationFrame(() => document.querySelectorAll('.bar i[data-w]').forEach(e => e.style.width = e.dataset.w + '%')); };

// ---------- landing ----------
let textIndex = null;
function buildIndex() {
  if (textIndex) return textIndex;
  const tmp = document.createElement('div');
  textIndex = TOPICS.map(t => { tmp.innerHTML = t.subs.map(s => s.html).join(' '); return { t, title: t.title.toLowerCase(), mod: t.mod.title.toLowerCase(), text: tmp.textContent.replace(/\s+/g, ' ') }; });
  return textIndex;
}
function hl(text, terms) { let o = esc(text); terms.forEach(w => { o = o.replace(new RegExp('(' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'ig'), '<mark class="hit">$1</mark>'); }); return o; }
function searchResults(q) {
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  const res = [];
  buildIndex().forEach(e => {
    const low = e.text.toLowerCase(); let score = 0, ok = true;
    terms.forEach(w => { const inT = e.title.includes(w), inM = e.mod.includes(w), c = low.split(w).length - 1; if (!inT && !inM && !c) ok = false; score += (inT ? 50 : 0) + (inM ? 5 : 0) + Math.min(c, 20); });
    if (!ok) return;
    const i = low.indexOf(terms[0]);
    const snip = i >= 0 ? (i > 50 ? '\u2026' : '') + e.text.slice(Math.max(0, i - 50), i + 110) + '\u2026' : '';
    res.push({ t: e.t, score, snip });
  });
  return res.sort((a, b) => b.score - a.score).slice(0, 40).map(r => ({ ...r, terms }));
}
function landing() {
  const done = TOPICS.filter(t => topicStatus(t) === 'done').length;
  const mastery = TOPICS.reduce((a, t) => a + topicMastery(t), 0) / TOPICS.length;
  const answered = Object.keys(S.q).length, due = dueList().length;
  view(`
    <h1>Active Directory Pentesting <span class="mute">\u2014 learn &amp; test</span></h1>
    <p class="mute">${MODS.length} modules \u00b7 ${TOPICS.length} topics \u00b7 ${TOPICS.reduce((a, t) => a + t.qs.length, 0)} auto-generated questions from the CAPE-Notes cheatsheet.</p>
    <div class="stats">
      <div class="stat"><b>${pct(mastery)}%</b><span>overall mastery</span></div>
      <div class="stat"><b>${done}/${TOPICS.length}</b><span>topics completed</span></div>
      <div class="stat"><b>${answered}</b><span>questions seen</span></div>
      <div class="stat"><b>${due}</b><span>due for review</span> ${due ? '<a href="#/review">start \u2192</a>' : ''}</div>
    </div>
    ${S.session ? `<div class="card" style="margin-bottom:16px"><b>Quiz in progress</b> \u2014 ${esc(scopeTitle(S.session.scope))} (${S.session.idx}/${S.session.ids.length}) <a class="btn" style="margin-left:10px;padding:6px 16px" href="#/quiz/${encodeURIComponent(S.session.scope)}">Resume</a></div>` : ''}
    <div class="search"><input id="q" type="search" placeholder="Search modules and topics\u2026  (press / )" autocomplete="off"></div>
    <div id="results"></div>`);
  const inp = $('#q'), out = $('#results');
  const showMods = () => { out.innerHTML = `<div class="grid">${MODS.map(m => { const s = modStatus(m), c = m.topics.filter(t => topicStatus(t) === 'done').length;
    return `<a class="card" href="#/m/${m.id}"><div class="num">MODULE ${String(m.num).padStart(2, '0')}</div><h3>${esc(m.title)}</h3><p>${esc(m.summary).slice(0, 130)}${m.summary.length > 130 ? '\u2026' : ''}</p>
      <div class="bar"><i data-w="${pct(modMastery(m))}"></i></div><div class="meta"><span>${c}/${m.topics.length} topics \u00b7 mastery ${pct(modMastery(m))}%</span>${stBadge(s)}</div></a>`; }).join('')}</div>`;
    requestAnimationFrame(() => document.querySelectorAll('.bar i[data-w]').forEach(e => e.style.width = e.dataset.w + '%')); };
  let tm;
  inp.oninput = () => { clearTimeout(tm); tm = setTimeout(() => {
    const q = inp.value.trim(); if (!q) return showMods();
    const r = searchResults(q);
    out.innerHTML = r.length ? `<div class="rows">${r.map(x => `<div class="row"><span class="num">${x.t.num}</span><div><a class="t" href="#/t/${x.t.id}"><h3>${hl(x.t.title, x.terms)}</h3></a><div class="mute" style="font-size:13px">${esc(x.t.mod.title)}</div>${x.snip ? `<p class="snip">${hl(x.snip, x.terms)}</p>` : ''}</div>${stBadge(topicStatus(x.t))}</div>`).join('')}</div>` : `<div class="empty">No topics match \u201c${esc(q)}\u201d.</div>`; }, 120); };
  showMods();
}
document.addEventListener('keydown', e => { if (e.key === '/' && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) { const i = $('#q'); if (i) { e.preventDefault(); i.focus(); } } });

// ---------- module ----------
function moduleView(m) {
  view(`
    <div class="crumbs"><a href="#/">All modules</a> / Module ${m.num}</div>
    <h1>${esc(m.title)}</h1>${stBadge(modStatus(m))}
    <p class="mute">${esc(m.summary)}</p>
    <div class="toolbar"><a class="btn" href="#/quiz/${encodeURIComponent('mod:' + m.id)}?fresh=1">Mixed module quiz</a><span class="mute">mastery ${pct(modMastery(m))}%</span></div>
    <div class="rows">${m.topics.map(t => `<div class="row"><span class="num">${t.num}</span><div><a class="t" href="#/t/${t.id}"><h3>${esc(t.title)}</h3></a>
      <div class="bar"><i data-w="${pct(topicMastery(t))}"></i></div><div class="meta"><span>${t.qs.length} questions \u00b7 mastery ${pct(topicMastery(t))}%</span>${stBadge(topicStatus(t))}</div></div>
      <a class="btn ghost go" href="#/t/${t.id}">Open</a></div>`).join('')}</div>`);
}

// ---------- topic ----------
function topicView(t, subId) {
  const i = TOPICS.indexOf(t), prev = TOPICS[i - 1], next = TOPICS[i + 1];
  const resume = S.session && S.session.scope === t.id;
  view(`
    <div class="crumbs"><a href="#/">Modules</a> / <a href="#/m/${t.mod.id}">${esc(t.mod.title)}</a> / ${t.num}</div>
    <h1>${esc(t.title)}</h1>${stBadge(topicStatus(t))}
    <p class="mute">${esc(t.summary)}</p>
    <div class="toolbar">
      <a class="btn" href="#/quiz/${t.id}${resume ? '' : '?fresh=1'}">${resume ? 'Resume quiz' : 'Test yourself'}</a>
      ${resume ? `<a class="btn ghost" href="#/quiz/${t.id}?fresh=1">Restart</a>` : ''}
      <span class="mute">${t.qs.length} questions \u00b7 mastery ${pct(topicMastery(t))}%</span><span class="sp"></span>
      <button class="pill" id="expAll">Expand all</button><button class="pill" id="colAll">Collapse all</button>
    </div>
    ${t.subs.map((s, k) => `<details class="sub" id="${s.id}" ${(subId ? s.id === subId : k === 0) ? 'open' : ''}><summary>${esc(s.title)}</summary><div class="body">${s.html}</div></details>`).join('')}
    <div class="pager">${prev ? `<a class="btn ghost" href="#/t/${prev.id}">\u2190 ${esc(prev.title)}</a>` : '<span></span>'}<a class="btn" href="#/quiz/${t.id}?fresh=1">Test yourself</a>${next ? `<a class="btn ghost" href="#/t/${next.id}">${esc(next.title)} \u2192</a>` : '<span></span>'}</div>`);
  $('#expAll').onclick = () => document.querySelectorAll('details.sub').forEach(d => d.open = true);
  $('#colAll').onclick = () => document.querySelectorAll('details.sub').forEach(d => d.open = false);
  document.querySelectorAll('.body pre').forEach(pre => { const b = document.createElement('button'); b.className = 'copy'; b.textContent = 'Copy'; b.onclick = () => { navigator.clipboard && navigator.clipboard.writeText(pre.innerText.replace(/Copy$/, '').trim()); b.textContent = 'Copied'; setTimeout(() => b.textContent = 'Copy', 1200); }; pre.appendChild(b); });
  document.querySelectorAll('.body img').forEach(im => im.onclick = () => { const lb = $('#lightbox'); $('img', lb).src = im.src; lb.hidden = false; });
  if (subId) { const el = document.getElementById(subId); if (el) { setTimeout(() => { el.scrollIntoView({ block: 'start' }); el.classList.add('flash'); }, 60); } }
}
$('#lightbox').onclick = () => $('#lightbox').hidden = true;

// ---------- quiz ----------
const shuf = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
function scopeTitle(s) { if (s === 'review') return 'Spaced review'; if (s.startsWith('mod:')) return MOD[s.slice(4)].title + ' \u2014 mixed'; return TOPIC[s] ? TOPIC[s].title : s; }
function pickIds(scope) {
  if (scope === 'review') {
    let ids = dueList().sort((a, b) => S.q[a].due - S.q[b].due);
    if (!ids.length) ids = Object.keys(S.q).filter(id => QS[id] && S.q[id].wrong > 0 && S.q[id].box < 4);
    return shuf(ids.slice(0, 12));
  }
  if (scope.startsWith('mod:')) return shuf(MOD[scope.slice(4)].topics.flatMap(t => shuf(t.qs).slice(0, 2))).slice(0, 12).map(q => q.id);
  return shuf(TOPIC[scope].qs).map(q => q.id);
}
function startQuiz(scope, fresh) {
  if (!(scope === 'review' || scope.startsWith('mod:') || TOPIC[scope])) { location.hash = '#/'; return; }
  if (!fresh && S.session && S.session.scope === scope) { S.session.t0 = Date.now(); }
  else {
    const ids = pickIds(scope);
    if (!ids.length) return view(`<div class="empty"><h2>All caught up \ud83c\udf89</h2><p>No questions to review yet. Take a topic quiz first \u2014 missed questions will resurface here on a spaced schedule.</p><a class="btn" href="#/">Browse modules</a></div>`);
    S.session = { scope, ids, idx: 0, res: [], answered: false, elapsed: 0, t0: Date.now() };
  }
  save(); renderQ(true);
}
let busy = false;
function renderQ(first) {
  const s = S.session, q = QS[s.ids[s.idx]], n = s.ids.length;
  const score = s.res.filter(r => r.ok).length;
  const typeLabel = { scenario: 'Scenario \u2014 what would you do?', concept: 'Concept check', cloze: 'Fill in the blank', recall: 'Recall' }[q.type];
  view(`<div class="qwrap">
    <div class="qhead"><a href="#/${scope2hash(s.scope)}">\u2190 Exit</a><span>${esc(scopeTitle(s.scope))} \u00b7 Q${s.idx + 1}/${n}</span><span class="score" id="score">${score}/${s.res.length} correct</span></div>
    <div class="pbar"><i id="pb" style="width:${s.idx / n * 100}%"></i></div>
    <div class="qcard in" id="card"><div class="qtype">${typeLabel}</div><div class="qprompt">${fmt(q.prompt)}</div>
      <div class="opts">${q.options.map((o, i) => `<button class="opt ${q.code ? 'mono' : ''}" data-i="${i}"><span class="k">${i + 1}</span><span class="t">${q.code ? esc(o.t) : fmt(o.t)}</span></button>`).join('')}</div>
      <div id="fb"></div><div class="qfoot" id="foot"></div></div></div>`);
  document.querySelectorAll('.opt').forEach(b => b.onclick = () => answer(+b.dataset.i));
  busy = false;
  requestAnimationFrame(() => { const pb = $('#pb'); if (pb) pb.style.width = ((s.idx + 0.02) / n * 100) + '%'; });
}
const scope2hash = sc => sc === 'review' || sc.startsWith('mod:') ? (sc === 'review' ? '' : 'm/' + sc.slice(4)) : 't/' + sc;
function answer(i) {
  const s = S.session; if (!s || s.answered || busy) return;
  const q = QS[s.ids[s.idx]], ok = q.options[i].ok, ci = q.options.findIndex(o => o.ok);
  s.answered = true; s.res.push({ id: q.id, ok, pick: i }); recordAnswer(q.id, ok); save();
  document.querySelectorAll('.opt').forEach((b, k) => { b.disabled = true; if (k === ci) b.classList.add('ok'); else if (k === i) b.classList.add('bad'); else b.classList.add('dim'); });
  const card = $('#card'); card.classList.remove('in'); void card.offsetWidth; card.classList.add(ok ? 'good' : 'shake');
  const sc = $('#score'); sc.textContent = `${s.res.filter(r => r.ok).length}/${s.res.length} correct`; if (ok) { sc.classList.add('bump'); }
  const last = s.idx === s.ids.length - 1;
  $('#pb').style.width = ((s.idx + 1) / s.ids.length * 100) + '%';
  $('#fb').innerHTML = `<div class="fb ${ok ? 'ok' : 'bad'}"><h4>${ok ? '\u2713 Correct' : '\u2717 Not quite'}</h4>
    ${!ok && q.options[i].why ? `<p><b>Why your pick is wrong:</b> ${fmt(q.options[i].why)}</p>` : ''}
    <p><b>${ok ? 'Why it\'s right' : 'Correct answer'}:</b> ${fmt(q.expl)}</p>
    <p>\ud83d\udcd6 <a href="#/t/${q.topic.id}?s=${q.ref.sub}">Review in notes: ${esc(q.ref.title)}</a></p></div>`;
  $('#foot').innerHTML = `<span class="mute">${ok ? '' : 'Will resurface in Review'}</span><button class="btn" id="next">${last ? 'See results' : 'Next question \u2192'}</button>`;
  $('#next').onclick = next; $('#next').focus();
}
function next() {
  const s = S.session; if (!s || !s.answered || busy) return; busy = true;
  s.elapsed += Date.now() - s.t0; s.t0 = Date.now(); s.answered = false; s.idx++;
  const card = $('#card'); card.classList.remove('good', 'shake'); card.classList.add('out');
  setTimeout(() => {
    if (s.idx >= s.ids.length) return finish();
    save(); renderQ();
  }, 220);
}
document.addEventListener('keydown', e => {
  if (!S.session || !location.hash.startsWith('#/quiz') && !location.hash.startsWith('#/review')) return;
  if (/^[1-9]$/.test(e.key)) { const q = QS[S.session.ids[S.session.idx]]; if (q && +e.key <= q.options.length) answer(+e.key - 1); }
  else if (e.key === 'Enter' && S.session.answered) { e.preventDefault(); next(); }
});
function finish() {
  const s = S.session; s.elapsed += 0;
  const right = s.res.filter(r => r.ok).length;
  S.last = { scope: s.scope, res: s.res, ids: s.ids, ms: s.elapsed, at: Date.now() };
  if (TOPIC[s.scope]) { const t = S.t[s.scope] || { attempts: 0, best: 0 }; t.attempts++; t.best = Math.max(t.best, right / s.ids.length); t.completed = true; S.t[s.scope] = t; }
  S.session = null; save(); busy = false;
  if (location.hash === '#/summary') summary(); else location.hash = '#/summary';
}
function mmss(ms) { const s = Math.round(ms / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
function summary() {
  const L = S.last; if (!L) { location.hash = '#/'; return; }
  const right = L.res.filter(r => r.ok).length, n = L.res.length, p = right / n;
  const missed = L.res.filter(r => !r.ok).map(r => QS[r.id]).filter(Boolean);
  const bySub = {}; missed.forEach(q => { (bySub[q.ref.sub] = bySub[q.ref.sub] || { q, c: 0 }).c++; });
  const msg = p === 1 ? 'Flawless! \ud83c\udfc6' : p >= .8 ? 'Great work!' : p >= .6 ? 'Solid \u2014 a little review will lock it in.' : 'Good start \u2014 revisit the notes below and retry.';
  view(`<div class="sum">
    <div class="qtype">Quiz complete</div><h1 style="margin-top:4px">${msg}</h1><div class="mute">${esc(scopeTitle(L.scope))}</div>
    <div class="ring"><svg width="170" height="170" viewBox="0 0 170 170"><defs><linearGradient id="g"><stop offset="0" stop-color="#6ea8ff"/><stop offset="1" stop-color="#9d7bff"/></linearGradient></defs><circle class="bg" cx="85" cy="85" r="70"/><circle class="fg" id="fg" cx="85" cy="85" r="70"/></svg><b id="cnt">0%</b></div>
    <div class="sstats"><div><b>${right}/${n}</b><span>correct</span></div><div><b>${mmss(L.ms)}</b><span>time taken</span></div><div><b>${n ? Math.round(L.ms / 1000 / n) : 0}s</b><span>per question</span></div></div>
    <div class="review">${missed.length ? `<h3>Topics to review</h3><ul>${Object.values(bySub).map(({ q, c }) => `<li><a href="#/t/${q.topic.id}?s=${q.ref.sub}">${esc(q.topic.title)} \u203a ${esc(q.ref.title)}</a> <span class="mute">\u00b7 ${c} missed</span></li>`).join('')}</ul><p class="mute">Missed questions are queued for spaced review.</p>` : '<p class="mute" style="text-align:center">Nothing to review \u2014 every answer was correct.</p>'}</div>
    <div class="actions">${TOPIC[L.scope] ? `<a class="btn" href="#/quiz/${L.scope}?fresh=1">Retry quiz</a><a class="btn ghost" href="#/t/${L.scope}">Back to notes</a>` : `<a class="btn" href="#/quiz/${encodeURIComponent(L.scope)}?fresh=1">Go again</a>`}
      ${dueList().length ? '<a class="btn ghost" href="#/review">Review missed (' + dueList().length + ')</a>' : ''}<a class="btn ghost" href="#/">All modules</a></div></div>`);
  requestAnimationFrame(() => setTimeout(() => { $('#fg').style.strokeDashoffset = 440 * (1 - p); }, 50));
  const t0 = performance.now(), cnt = $('#cnt');
  (function tick(t) { const k = Math.min(1, (t - t0) / 1400); cnt.textContent = Math.round(p * 100 * (1 - Math.pow(1 - k, 3))) + '%'; if (k < 1) requestAnimationFrame(tick); })(t0);
  if (p >= .5) confetti(Math.round(40 + p * 160));
}
function confetti(n) {
  if (matchMedia('(prefers-reduced-motion:reduce)').matches) return;
  const c = $('#confetti'), x = c.getContext('2d'); c.width = innerWidth; c.height = innerHeight;
  const cols = ['#6ea8ff', '#9d7bff', '#3ddc97', '#ffb454', '#ff6b6b'];
  const ps = Array.from({ length: n }, () => ({ x: innerWidth / 2 + (Math.random() - .5) * 200, y: innerHeight * .35, vx: (Math.random() - .5) * 14, vy: -Math.random() * 14 - 3, w: 6 + Math.random() * 6, h: 4 + Math.random() * 6, r: Math.random() * 6, vr: (Math.random() - .5) * .4, c: cols[Math.random() * cols.length | 0] }));
  let f = 0;
  (function loop() { x.clearRect(0, 0, c.width, c.height); ps.forEach(p => { p.vy += .35; p.vx *= .99; p.x += p.vx; p.y += p.vy; p.r += p.vr; x.save(); x.translate(p.x, p.y); x.rotate(p.r); x.fillStyle = p.c; x.globalAlpha = Math.max(0, 1 - f / 160); x.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); x.restore(); });
    if (++f < 170) requestAnimationFrame(loop); else x.clearRect(0, 0, c.width, c.height); })();
}
window.addEventListener('beforeunload', () => { if (S.session) { S.session.elapsed += Date.now() - S.session.t0; S.session.t0 = Date.now(); save(); } });
route();
})();
