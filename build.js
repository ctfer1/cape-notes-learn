// Content pipeline: notes/*.md -> modules/topics -> auto-generated quiz questions -> dist/data.js
const fs = require('fs');
const path = require('path');
const { marked } = require('marked');

const NOTES = path.join(__dirname, 'src', 'notes');
const files = fs.readdirSync(NOTES).filter(f => /^ch\d+\.md$/.test(f)).sort((a, b) => parseInt(a.slice(2)) - parseInt(b.slice(2)));

// ---------- helpers ----------
const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };
function rng(seed) { let s = (parseInt(hash(String(seed)), 36) || 1) >>> 0; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
const shuffle = (a, r) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const clean = s => (s || '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const plain = s => clean(s).replace(/\*\*|__|`/g, '').replace(/(^|\s)\*(\S[^*]*)\*/g, '$1$2').trim();
const sentences = s => clean(s).split(/(?<=[.!?])\s+(?=[A-Z`*])/).map(x => x.trim()).filter(Boolean);
const firstSentence = s => { const x = sentences(s)[0] || ''; return x; };
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const MASK = '\u2588\u2588\u2588';
const trunc = (s, n) => s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + '\u2026' : s;
const mdPlain = s => plain(s).replace(/\s+/g, ' ');

// ---------- parse ----------
const modules = [];
files.forEach((f, mi) => {
  const md = fs.readFileSync(path.join(NOTES, f), 'utf8').replace(/\.\.\/images\//g, 'images/');
  const tokens = marked.lexer(md);
  const mod = { id: 'm' + (mi + 1), num: mi + 1, title: '', intro: [], h2: [] };
  let cur = null, sub = null;
  for (const t of tokens) {
    if (t.type === 'heading' && t.depth === 1) { mod.title = plain(t.text); continue; }
    if (t.type === 'heading' && t.depth === 2) {
      cur = { title: plain(t.text), subs: [] }; mod.h2.push(cur);
      sub = { title: 'Overview', depth: 2, tokens: [] }; cur.subs.push(sub); continue;
    }
    if (t.type === 'space' || t.type === 'hr') continue;
    if (!cur) { mod.intro.push(t); continue; }
    if (t.type === 'heading' && t.depth === 3) { sub = { title: plain(t.text), depth: 3, tokens: [] }; cur.subs.push(sub); continue; }
    sub.tokens.push(t);
  }
  modules.push(mod);
});

const tokText = t => t.raw || '';
const subSize = s => s.tokens.reduce((a, t) => a + tokText(t).length, 0);
const hasContent = s => subSize(s) > 0;

// Build topics from h2 sections; split oversized ones, merge tiny ones.
modules.forEach(mod => {
  const topics = [];
  mod.h2.forEach(h => {
    h.subs = h.subs.filter(hasContent);
    if (!h.subs.length) return;
    const size = h.subs.reduce((a, s) => a + subSize(s), 0);
    if (size > 15000 && h.subs.length >= 4) {
      const groups = []; let g = [], gs = 0;
      h.subs.forEach(s => { g.push(s); gs += subSize(s); if (gs > 7000) { groups.push(g); g = []; gs = 0; } });
      if (g.length) { if (gs < 2500 && groups.length) groups[groups.length - 1].push(...g); else groups.push(g); }
      groups.forEach((gr, i) => {
        const named = gr.filter(s => s.title !== 'Overview').map(s => s.title);
        topics.push({ title: `${h.title} \u2014 ${i === 0 && gr[0].title === 'Overview' ? 'Part ' + (i + 1) : (named.length > 1 ? named[0] + ' & more' : named[0] || 'Part ' + (i + 1))}`, subs: gr, group: h.title });
      });
    } else topics.push({ title: h.title, subs: h.subs, group: null });
  });
  // merge tiny, quiz-less topics into previous
  const merged = [];
  topics.forEach(t => {
    const size = t.subs.reduce((a, s) => a + subSize(s), 0);
    if (size < 900 && merged.length) {
      const prev = merged[merged.length - 1];
      t.subs.forEach((s, i) => prev.subs.push(i === 0 && s.title === 'Overview' ? { ...s, title: t.title, depth: 3 } : s));
    } else merged.push(t);
  });
  mod.topics = merged;
});

// ---------- fact extraction ----------
function tableFacts(tok) {
  const rows = tok.rows || [];
  const out = [];
  rows.forEach(r => {
    if (r.length < 2) return;
    const term = clean(r[0].text), desc = r.slice(1).map(c => clean(c.text)).sort((a, b) => b.length - a.length)[0];
    out.push({ term, desc });
  });
  return out;
}
function cmdLine(l) { return l.replace(/^(PS [^>]*>|C:\\[^>]*>|\$ |#>|>)\s*/, '').trim(); }
function isCommandish(l) {
  if (!l || l.length < 8 || l.length > 170) return false;
  if (/^[\[\]{}|+\-=*<@]/.test(l) && !/^-\w/.test(l)) return false;
  if (/^(#|\/\/|--\s|REM\b)/.test(l)) return false;
  if (/^\$?\w+\s*=/.test(l)) return false;
  const tk = l.split(/\s+/);
  if (tk.length < 2) return false;
  return /^[A-Za-z.\/~\\$][\w.\/\\:-]*$/.test(tk[0]);
}
function joinLines(lines, i) {
  let l = lines[i].trim();
  let j = i;
  while (/(\\|`)$/.test(l) && j + 1 < lines.length) { j++; l = l.replace(/(\\|`)$/, '').trim() + ' ' + lines[j].trim(); }
  return l.replace(/\s+/g, ' ');
}
const SKIPLANG = new Set(['text', 'txt', 'plaintext', 'json', 'xml', 'output', 'console', 'ini', 'yaml', 'yml', 'csv']);
function codeFacts(tok, para) {
  if (SKIPLANG.has((tok.lang || '').toLowerCase())) return [];
  const lines = tok.text.split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    const cm = l.match(/^(?:#|\/\/)\s*(.{14,110})$/);
    if (cm && cm[1].trim().split(/\s+/).length < 3) { continue; }
    if (cm) {
      let j = i + 1; while (j < lines.length && !lines[j].trim()) j++;
      const nxt = j < lines.length ? cmdLine(joinLines(lines, j)) : '';
      if (isCommandish(nxt)) out.push({ cmd: nxt, comment: cm[1].replace(/[:.]$/, '') });
    }
  }
  if (!out.length) {
    const first = lines.map((l, k) => cmdLine(joinLines(lines, k))).find(isCommandish);
    if (first && para) out.push({ cmd: first, para });
    else if (first) out.push({ cmd: first });
  }
  return out;
}

function extractFacts(topic) {
  const F = { defs: [], cmds: [], cloze: [], subs: [] };
  topic.subs.forEach(sub => {
    let lastPara = null;
    const rec = { title: sub.title, id: sub.id, first: '' };
    sub.tokens.forEach(t => {
      if (t.type === 'table') tableFacts(t).forEach(f => F.defs.push({ ...f, sub }));
      else if (t.type === 'code') { codeFacts(t, lastPara && lastPara.length <= 280 ? lastPara : null).forEach(c => F.cmds.push({ ...c, sub })); lastPara = null; }
      else if (t.type === 'paragraph' || t.type === 'blockquote' || t.type === 'list') {
        let texts = [];
        if (t.type === 'list') texts = t.items.map(i => i.text);
        else if (t.type === 'blockquote') texts = [t.text];
        else texts = [t.text];
        texts.forEach(tx => sentences(tx).forEach(s => F.cloze.push({ s, sub, quote: t.type === 'blockquote' })));
        if (t.type === 'paragraph') { lastPara = clean(t.text); if (!rec.first) rec.first = firstSentence(t.text); }
        if (t.type === 'blockquote' && !rec.first) rec.first = firstSentence(t.text);
      }
    });
    F.subs.push(rec);
  });
  return F;
}

// ---------- question generation ----------
const CUE = /\b(because|so that|which means|allows?|lets?|requires?|only|instead|unless|since|if|when|means|prevents?|enables?|without|rather than|regardless|can|cannot|must|never|always)\b/i;
const keyTerms = s => {
  const out = [];
  for (const m of s.matchAll(/\*\*([^*]{2,32})\*\*|`([^`]{2,32})`/g)) out.push({ term: (m[1] || m[2]).trim(), kind: m[1] ? 'b' : 'c', raw: m[0] });
  return out;
};
const stripBold = s => s.replace(/\*\*/g, '');

function pickDistractors(correct, pool, r, n = 3, key = x => x) {
  const tiers = Array.isArray(pool[0]) ? pool : [pool];
  const cl = key(correct).length;
  const seen = new Set([key(correct).toLowerCase()]);
  const out = [];
  for (const tier of tiers) {
    const uniq = [];
    tier.forEach(p => { const k = key(p).toLowerCase(); if (!seen.has(k) && key(p).length) { seen.add(k); uniq.push(p); } });
    const near = uniq.slice().sort((a, b) => Math.abs(key(a).length - cl) - Math.abs(key(b).length - cl)).slice(0, Math.max((n - out.length) * 2, 4));
    shuffle(near, r).slice(0, n - out.length).forEach(x => out.push(x));
    if (out.length >= n) break;
  }
  return out;
}

function buildQuestions(mod, topic, F, modF) {
  const cands = [];
  const r = rng(topic.id);
  const globalDefs = modF.flatMap(x => x.defs);
  const globalCmds = modF.flatMap(x => x.cmds);
  const globalCloze = modF.flatMap(x => x.cloze);

  // 1) scenario / command questions
  F.cmds.forEach((c) => {
    let ctx = c.comment || c.para;
    if (!ctx) return;
    ctx = stripBold(ctx.replace(/^[#\/\s]+/, '').replace(/`/g, ''));
    const tool = c.cmd.split(/\s+/)[0].replace(/^\.[\/\\]/, '');
    let shown = ctx;
    if (!c.comment && tool.length > 3) shown = shown.replace(new RegExp(escRe(tool), 'gi'), MASK);
    if (c.comment && shown.includes(c.cmd)) return;
    shown = shown.replace(/[:.]$/, '');
    if (shown.length < 18) return;
    const tool0 = c.cmd.split(/\s+/)[0];
    const sameTopic = F.cmds.filter(x => x !== c && x.cmd !== c.cmd);
    const sameTool = globalCmds.filter(x => x.cmd !== c.cmd && x.cmd.split(/\s+/)[0] === tool0);
    const rest = globalCmds.filter(x => x.cmd !== c.cmd);
    const dis = pickDistractors(c, [sameTopic.filter(x => x.cmd.split(/\s+/)[0] === tool0).concat(sameTool), sameTopic, rest], r, 3, x => trunc(x.cmd, 140));
    if (dis.length < 3) return;
    const framing = c.comment
      ? `Scenario \u2014 you're working on \u201c${topic.title}\u201d and need to: \u201c${trunc(shown, 200)}\u201d. Which command do you run?`
      : `Scenario \u2014 ${trunc(shown, 260)}${/[.?!:]$/.test(shown) ? '' : '.'} Which command do you run?`;
    const flags = F.defs.filter(d => /^`?-{1,2}[\w-]+`?$/.test(d.term) && c.sub === d.sub && c.cmd.split(/\s+/).includes(d.term.replace(/`/g, ''))).slice(0, 2);
    let expl = `\`${trunc(c.cmd, 160)}\` is the right fit. The notes cover it under \u201c${c.sub.title}\u201d${c.comment ? `: \u201c${c.comment}\u201d` : ''}.`;
    if (flags.length) expl += ' Key flags: ' + flags.map(f => `\`${f.term.replace(/`/g, '')}\` \u2014 ${trunc(mdPlain(f.desc), 100)}`).join('; ') + '.';
    cands.push({
      type: 'scenario', w: c.comment ? 4 : 3, sub: c.sub, prompt: framing, code: true,
      options: [{ t: trunc(c.cmd, 140), ok: true }].concat(dis.map(d => ({ t: trunc(d.cmd, 140), why: `That command is for a different task${d.comment ? ` (\u201c${trunc(d.comment, 80)}\u201d)` : ''} \u2014 see \u201c${d.sub.title}\u201d.` }))),
      expl
    });
  });

  // 2) definition / flag questions from tables
  F.defs.forEach(d => {
    const term = d.term.replace(/\*\*/g, '');
    const bare = term.replace(/`/g, '');
    if (bare.length < 2 || bare.length > 45 || d.desc.length < 20) return;
    if (/^(tool|command|flag|description|option|property|attribute|function|type|name)$/i.test(bare)) return;
    const codeish = /^`.*`$/.test(term) || /^-{1,2}\w/.test(bare);
    let desc = trunc(stripBold(d.desc), 170);
    const siblings = F.defs.filter(x => x !== d && x.sub === d.sub);
    const poolD = [siblings, F.defs.filter(x => x !== d && x.sub !== d.sub), globalDefs.filter(x => x.sub.title !== d.sub.title)];
    if (codeish) {
      const dis = pickDistractors(d, poolD, r, 3, x => trunc(stripBold(x.desc), 170));
      if (dis.length < 3) return;
      cands.push({
        type: 'concept', w: 2.2, sub: d.sub,
        prompt: `In the notes' reference for \u201c${d.sub.title}\u201d, what does \`${bare}\` do?`,
        options: [{ t: desc, ok: true }].concat(dis.map(x => ({ t: trunc(stripBold(x.desc), 170), why: `That describes \`${x.term.replace(/`/g, '')}\` instead.` }))),
        expl: `\`${bare}\` \u2014 ${desc}`
      });
    } else {
      const asScn = parseInt(hash(d.term), 36) % 2 === 0;
      const dis = pickDistractors(d, poolD.map(t => t.filter(x => x.term.length < 46)), r, 3, x => x.term.replace(/\*\*|`/g, ''));
      if (dis.length < 3) return;
      let masked = desc.replace(new RegExp(escRe(bare), 'gi'), MASK);
      cands.push({
        type: asScn ? 'scenario' : 'concept', w: 2.6, sub: d.sub,
        prompt: asScn ? `Scenario \u2014 during \u201c${topic.title}\u201d you need something that fits this description:\n\u201c${masked}\u201d\nWhich do you reach for?` : `Which of these matches the following description?\n\u201c${masked}\u201d`,
        options: [{ t: bare, ok: true }].concat(dis.map(x => ({ t: x.term.replace(/\*\*|`/g, ''), why: `${x.term.replace(/\*\*|`/g, '')} is actually: ${trunc(stripBold(x.desc), 110)}` }))),
        expl: `${bare} \u2014 ${desc}`
      });
    }
  });

  // 3) cloze concept questions from sentences with key terms
  const termPool = F.cloze.flatMap(c => keyTerms(c.s).map(k => ({ ...k, sub: c.sub })));
  const termPoolMod = globalCloze.flatMap(c => keyTerms(c.s).map(k => ({ ...k, sub: c.sub })));
  F.cloze.forEach(c => {
    const s = c.s;
    if (s.length < 60 || s.length > 240 || !(CUE.test(s) || c.quote)) return;
    const ks = keyTerms(s).filter(k => /^[\w.$@-]+( [\w.$@-]+){0,2}$/.test(k.term) && !/:$/.test(k.term) && !/^-/.test(k.term) && s.indexOf(k.raw) > 12);
    if (!ks.length) return;
    const k = ks[Math.floor(r() * ks.length)];
    const bare = k.term;
    if (!/[A-Za-z]{3}/.test(bare)) return;
    const blanked = stripBold(s.replace(k.raw, '_____').replace(/`/g, '')).replace(/\s+/g, ' ');
    if (!blanked.includes('_____') || blanked.split('_____').length > 2) return;
    const ok = x => x.kind === k.kind && x.term !== bare && /^[\w.$@-]+( [\w.$@-]+){0,2}$/.test(x.term) && !/^-/.test(x.term) && Math.abs(x.term.length - bare.length) < 14;
    const pool = [termPool.filter(ok), termPoolMod.filter(ok)];
    const dis = pickDistractors({ term: bare }, pool, r, 3, x => x.term);
    if (dis.length < 3) return;
    cands.push({
      type: 'cloze', w: c.quote ? 3 : 2, sub: c.sub,
      prompt: `Which term completes this statement?\n\u201c${blanked}\u201d`,
      options: [{ t: bare, ok: true }].concat(dis.map(x => ({ t: x.term, why: `${x.term} appears elsewhere in the notes (\u201c${x.sub.title}\u201d) but doesn't fit this statement.` }))),
      expl: `${stripBold(s.replace(/`/g, ''))}`
    });
  });

  // 4) fallback: which section covers this?
  const withFirst = F.subs.filter(s => s.first && s.first.length > 50 && s.title !== 'Overview');
  withFirst.forEach(s => {
    const pool = F.subs.filter(x => x !== s && x.title !== 'Overview').concat(modF.flatMap(m => m.subs).filter(x => x.title !== s.title && x.title !== 'Overview'));
    const dis = pickDistractors(s, pool, r, 3, x => x.title);
    if (dis.length < 3) return;
    const prompt = trunc(stripBold(s.first).replace(/`/g, ''), 220).replace(new RegExp(escRe(s.title), 'gi'), MASK);
    cands.push({
      type: 'recall', w: 1, sub: s, prompt: `Which section of the notes does this passage come from?\n\u201c${prompt}\u201d`,
      options: [{ t: s.title, ok: true }].concat(dis.map(x => ({ t: x.title, why: `That section covers \u201c${trunc(stripBold(x.first || x.title).replace(/`/g, ''), 90)}\u201d.` }))),
      expl: `This passage opens the \u201c${s.title}\u201d section.`
    });
  });

  // ---------- selection: 3-5 questions, mixed types, spread across subsections ----------
  const picked = [];
  const usedSubs = {}, usedPrompts = new Set();
  const typeCount = {};
  const ranked = shuffle(cands, r).sort((a, b) => b.w + r() * 1.2 - (a.w + r() * 1.2));
  const target = Math.min(5, Math.max(3, Math.round(F.subs.length / 2) + 2));
  const take = (filter) => {
    for (const c of ranked) {
      if (picked.length >= 5) return;
      if (picked.includes(c) || !filter(c)) continue;
      if (usedPrompts.has(c.prompt)) continue;
      picked.push(c); usedPrompts.add(c.prompt); usedSubs[c.sub.id] = (usedSubs[c.sub.id] || 0) + 1; typeCount[c.type] = (typeCount[c.type] || 0) + 1;
      return true;
    }
  };
  take(c => c.type === 'scenario');
  take(c => c.type === 'concept' && !usedSubs[c.sub.id]);
  take(c => c.type === 'cloze' && !usedSubs[c.sub.id]);
  take(c => c.type === 'scenario' && !usedSubs[c.sub.id]);
  take(c => !usedSubs[c.sub.id] && c.type !== 'recall');
  while (picked.length < target) { if (!take(c => c.type !== 'recall' && (usedSubs[c.sub.id] || 0) < 2 && (typeCount[c.type] || 0) < 3)) break; }
  while (picked.length < 3) { if (!take(c => true)) break; }
  return picked;
}

// ---------- assemble ----------
function prep() {
  modules.forEach(mod => mod.topics.forEach((t, ti) => {
    t.id = `${mod.id}-t${ti + 1}`; t.num = `${mod.num}.${ti + 1}`;
    const seen = {};
    t.subs.forEach(s => { let b = slug(s.title) || 's'; seen[b] = (seen[b] || 0) + 1; s.id = `${t.id}-${b}${seen[b] > 1 ? seen[b] : ''}`; });
  }));
  modules.forEach(mod => { modFacts[mod.id] = mod.topics.map(t => extractFacts(t)); });
  modules.forEach(mod => mod.topics.forEach((t, i) => { modFacts[mod.id][i].subs.forEach((rec, k) => { rec.id = t.subs[k].id; }); }));
}
const modFacts = {};
// merge topics that cannot yield 3 questions into their neighbour
for (let pass = 0; pass < 4; pass++) {
  prep();
  let changed = false;
  modules.forEach(mod => {
    for (let i = mod.topics.length - 1; i >= 0; i--) {
      const F = modFacts[mod.id][i];
      const n = buildQuestions(mod, mod.topics[i], F, [F].concat(modFacts[mod.id].filter((_, j) => j !== i))).length;
      if (n < 3 && mod.topics.length > 1) {
        const t = mod.topics[i], tgt = i > 0 ? mod.topics[i - 1] : mod.topics[1];
        const subs = t.subs.map((s, k) => k === 0 && s.title === 'Overview' ? { ...s, title: t.title, depth: 3 } : s);
        if (i > 0) tgt.subs.push(...subs); else tgt.subs.unshift(...subs);
        mod.topics.splice(i, 1); changed = true; break;
      }
    }
  });
  if (!changed) break;
}
prep();

const render = tokens => {
  const arr = Object.assign(tokens.slice(), { links: tokens.links || {} });
  let html = marked.parser(arr);
  html = html.replace(/<table>/g, '<div class="tw"><table>').replace(/<\/table>/g, '</table></div>')
    .replace(/<img src="([^"]+)" alt="([^"]*)"[^>]*>/g, (m, src, alt) => `<figure><img loading="lazy" src="${src}" alt="${alt}"><figcaption>${alt}</figcaption></figure>`);
  return html;
};

const outMods = [];
let totalQ = 0, noQ = [];
modules.forEach(mod => {
  const topics = mod.topics.map((t, i) => {
    const F = modFacts[mod.id][i];
    const others = modFacts[mod.id].filter((_, j) => j !== i);
    const modF = [F].concat(others);
    const picked = buildQuestions(mod, t, F, modF);
    const r = rng('o' + t.id);
    const qs = picked.map((c, qi) => ({
      id: `${t.id}-q${hash(c.prompt + c.options[0].t)}`,
      type: c.type, prompt: c.prompt, code: !!c.code,
      options: shuffle(c.options, r).map(o => ({ t: o.t, ok: !!o.ok, why: o.why || '' })),
      expl: c.expl, ref: { sub: c.sub.id, title: c.sub.title }
    }));
    totalQ += qs.length; if (qs.length < 3) noQ.push(`${t.id} ${t.title} (${qs.length})`);
    const firstPara = t.subs.flatMap(s => s.tokens).find(x => x.type === 'paragraph');
    return {
      id: t.id, num: t.num, title: t.title, group: t.group,
      summary: firstPara ? trunc(mdPlain(firstPara.text), 220) : '',
      subs: t.subs.map(s => ({ id: s.id, title: s.title, html: render(s.tokens) })),
      qs
    };
  });
  const introTok = mod.intro.filter(x => x.type !== 'space');
  outMods.push({
    id: mod.id, num: mod.num, title: mod.title,
    intro: introTok.length ? render(introTok.filter(x => x.type !== 'hr')) : '',
    summary: (() => { const p = introTok.find(x => x.type === 'paragraph'); return p ? trunc(mdPlain(p.text), 200) : ''; })(),
    topics
  });
});

fs.mkdirSync(path.join(__dirname, 'dist'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'dist', 'data.js'), 'window.CAPE_DATA=' + JSON.stringify({ modules: outMods }) + ';');
console.log('modules', outMods.length, 'topics', outMods.reduce((a, m) => a + m.topics.length, 0), 'questions', totalQ);
console.log('topics with <3 qs:', noQ.length); noQ.slice(0, 40).forEach(x => console.log('  ', x));
const typeStats = {}; outMods.forEach(m => m.topics.forEach(t => t.qs.forEach(q => typeStats[q.type] = (typeStats[q.type] || 0) + 1))); console.log(typeStats);

