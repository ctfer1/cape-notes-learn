const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const dist = path.join(__dirname, '..', 'dist');
const read = name => fs.readFileSync(path.join(dist, name), 'utf8');
const nonempty = (value, label) => {
  assert.equal(typeof value, 'string', `${label} must be a string`);
  assert.ok(value.trim(), `${label} must not be empty`);
};

function loadData() {
  const context = { window: {} };
  vm.runInNewContext(read('data.js'), context, { filename: 'dist/data.js', timeout: 5000 });
  return context.window.CAPE_DATA;
}

test('essential distribution assets are present and connected', () => {
  const html = read('index.html');
  nonempty(read('style.css'), 'style.css');
  new vm.Script(read('app.js'), { filename: 'dist/app.js' });
  assert.match(html, /<main\b[^>]*\bid=["']app["']/i);
  assert.match(html, /<link\b[^>]*\bhref=["']style\.css["']/i);
  const dataScript = html.search(/<script\b[^>]*\bsrc=["']data\.js["']/i);
  const appScript = html.search(/<script\b[^>]*\bsrc=["']app\.js["']/i);
  assert.ok(dataScript >= 0 && appScript > dataScript, 'data.js must load before app.js');
});

test('generated modules, topics and subsections have valid unique IDs', () => {
  const data = loadData();
  assert.ok(data && Array.isArray(data.modules) && data.modules.length, 'modules must be a nonempty array');
  const ids = new Set();
  function unique(id, label) {
    nonempty(id, `${label} id`);
    assert.ok(!ids.has(id), `duplicate id: ${id}`);
    ids.add(id);
  }
  for (const mod of data.modules) {
    unique(mod.id, 'module');
    nonempty(mod.title, `${mod.id} title`);
    assert.ok(Number.isInteger(mod.num) && mod.num > 0, `${mod.id} number`);
    assert.equal(typeof mod.intro, 'string', `${mod.id} intro`);
    assert.equal(typeof mod.summary, 'string', `${mod.id} summary`);
    assert.ok(Array.isArray(mod.topics) && mod.topics.length, `${mod.id} topics`);
    for (const topic of mod.topics) {
      unique(topic.id, 'topic');
      nonempty(topic.num, `${topic.id} number`);
      nonempty(topic.title, `${topic.id} title`);
      assert.equal(typeof topic.summary, 'string', `${topic.id} summary`);
      assert.ok(Array.isArray(topic.subs) && topic.subs.length, `${topic.id} subsections`);
      assert.ok(Array.isArray(topic.qs), `${topic.id} questions`);
      for (const sub of topic.subs) {
        unique(sub.id, 'subsection');
        nonempty(sub.title, `${sub.id} title`);
        nonempty(sub.html, `${sub.id} html`);
      }
    }
  }
});

test('quiz questions have valid answers and links to their own subsections', () => {
  const data = loadData();
  const ids = new Set();
  let count = 0;
  for (const mod of data.modules) for (const topic of mod.topics) for (const q of topic.qs) {
    count++;
    nonempty(q.id, 'question id');
    assert.ok(!ids.has(q.id), `duplicate question id: ${q.id}`);
    ids.add(q.id);
    assert.ok(['scenario', 'concept', 'cloze', 'recall'].includes(q.type), `${q.id} type`);
    nonempty(q.prompt, `${q.id} prompt`);
    nonempty(q.expl, `${q.id} explanation`);
    assert.equal(typeof q.code, 'boolean', `${q.id} code flag`);
    assert.ok(Array.isArray(q.options) && q.options.length >= 2, `${q.id} options`);
    for (const option of q.options) {
      nonempty(option.t, `${q.id} option`);
      assert.equal(typeof option.ok, 'boolean', `${q.id} answer flag`);
      assert.equal(typeof option.why, 'string', `${q.id} option explanation`);
    }
    const correct = q.options.flatMap((option, index) => option.ok ? [index] : []);
    assert.equal(correct.length, 1, `${q.id} must have exactly one correct answer index`);
    assert.ok(correct[0] >= 0 && correct[0] < q.options.length, `${q.id} correct index out of range`);
    assert.ok(q.ref && typeof q.ref.sub === 'string', `${q.id} reference`);
    const sub = topic.subs.find(s => s.id === q.ref.sub);
    assert.ok(sub, `${q.id} references a missing subsection in ${topic.id}`);
    assert.equal(q.ref.title, sub.title, `${q.id} reference title`);
  }
  assert.ok(count > 0, 'expected at least one question in the distribution');
});

test('local images referenced by generated notes exist', () => {
  const data = loadData();
  for (const mod of data.modules) for (const topic of mod.topics) for (const sub of topic.subs) {
    for (const match of sub.html.matchAll(/<img\b[^>]*\bsrc=["']([^"']+)["']/gi)) {
      const src = match[1];
      if (!src.startsWith('images/')) continue;
      assert.ok(fs.existsSync(path.join(dist, src)), `${sub.id} missing image ${src}`);
    }
  }
});
