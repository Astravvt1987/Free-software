// Plain-node tests: wake word, yes/no, tools, and the Claude + Ollama loops against fake servers.
const http = require('http'); const fs = require('fs'); const os = require('os'); const path = require('path');
const assert = require('assert');
const Wake = require('../renderer/wake.js');
const { Store } = require('../lib/store');
const { Tools } = require('../lib/tools');
const { Brain } = require('../lib/brain');

let pass = 0; const t = (n, f) => Promise.resolve().then(f).then(() => { pass++; console.log('ok  ', n); }, (e) => { console.log('FAIL', n, '\n', e.stack); process.exitCode = 1; });

(async () => {
  // wake word
  await t('wake: plain', () => assert.deepStrictEqual(Wake.findWake('Jarvis, open notepad', 'jarvis'), { found: true, rest: 'open notepad' }));
  await t('wake: hey', () => assert.strictEqual(Wake.findWake('Hey Jarvis what time is it', 'jarvis').rest, 'what time is it'));
  await t('wake: mishear travis', () => assert.ok(Wake.findWake('Travis set a timer', 'jarvis').found));
  await t('wake: only word', () => assert.deepStrictEqual(Wake.findWake('Jarvis.', 'jarvis'), { found: true, rest: '' }));
  await t('wake: mention late is ignored', () => assert.ok(!Wake.findWake('I was telling my friend that jarvis is a film character', 'jarvis').found));
  await t('wake: unrelated', () => assert.ok(!Wake.findWake('what is the weather today', 'jarvis').found));
  await t('wake: custom two words', () => assert.strictEqual(Wake.findWake('okay computer play music', 'okay computer').rest, 'play music'));
  await t('yes/no', () => { assert.strictEqual(Wake.yesNo('Yes please'), true); assert.strictEqual(Wake.yesNo('No.'), false); assert.strictEqual(Wake.yesNo('maybe'), null); assert.strictEqual(Wake.yesNo('go ahead'), true); });
  await t('clean transcript', () => { assert.strictEqual(Wake.cleanTranscript(' [BLANK_AUDIO] '), ''); assert.strictEqual(Wake.cleanTranscript('Thank you.'), ''); assert.strictEqual(Wake.cleanTranscript('open (music) notepad'), 'open notepad'); });

  // tools
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wv-')); const docs = path.join(dir, 'docs'); fs.mkdirSync(docs);
  fs.writeFileSync(path.join(docs, 'Budget 2026.txt'), 'rent 500 food 200'); fs.writeFileSync(path.join(dir, 'secret.txt'), 'nope'); fs.writeFileSync(path.join(docs, 'run.bat'), 'echo');
  const store = new Store(path.join(dir, 'data'), null); store.saveSettings({ folders: [docs] });
  const opened = []; let confirmAnswer = true; const said = [];
  const tools = new Tools({ store, shell: { openPath: async (p) => { opened.push(p); return ''; }, openExternal: async (u) => { opened.push(u); } }, confirm: async () => confirmAnswer, notify: (x) => said.push(x), appRoots: [] });
  await t('tool: files_search finds', async () => assert.match(await tools.run('files_search', { query: 'budget' }), /Budget 2026\.txt/));
  await t('tool: files_read inside folder', async () => assert.match(await tools.run('files_read', { path: path.join(docs, 'Budget 2026.txt') }), /rent 500/));
  await t('tool: files_read outside folder blocked', async () => assert.match(await tools.run('files_read', { path: path.join(dir, 'secret.txt') }), /not in the folders/));
  await t('tool: path traversal blocked', async () => assert.match(await tools.run('files_read', { path: path.join(docs, '..', 'secret.txt') }), /not in the folders/));
  await t('tool: cannot open .bat', async () => assert.match(await tools.run('file_open', { path: path.join(docs, 'run.bat') }), /do not open programs/));
  await t('tool: open url only http(s)', async () => { assert.match(await tools.run('open_url', { url: 'file:///etc/passwd' }), /Only http/); assert.match(await tools.run('open_url', { url: 'https://example.com/x' }), /Opened example/); });
  await t('tool: create file confirm yes', async () => { const p = path.join(docs, 'new.txt'); assert.match(await tools.run('file_create', { path: p, content: 'hi' }), /Created/); assert.strictEqual(fs.readFileSync(p, 'utf8'), 'hi'); assert.match(await tools.run('file_create', { path: p, content: 'again' }), /new \(1\)\.txt/); });
  await t('tool: create file confirm no', async () => { confirmAnswer = false; const p = path.join(docs, 'no.txt'); assert.match(await tools.run('file_create', { path: p, content: 'x' }), /said no/); assert.ok(!fs.existsSync(p)); confirmAnswer = true; });
  await t('tool: create wrong ext', async () => assert.match(await tools.run('file_create', { path: path.join(docs, 'a.exe'), content: 'x' }), /only create/));
  await t('tool: notes+todos', async () => { await tools.run('note_add', { text: 'buy milk' }); assert.match(await tools.run('note_list', {}), /buy milk/); await tools.run('todo_add', { text: 'call Sam' }); assert.match(await tools.run('todo_list', {}), /call Sam/); await tools.run('todo_done', { id: 1 }); assert.match(await tools.run('todo_list', {}), /empty/); });
  await t('tool: timer fires', async () => { await tools.run('timer_set', { seconds: 1, label: 'tea' }); await new Promise((r) => setTimeout(r, 1300)); assert.ok(said.some((x) => /tea timer/.test(x))); });
  await t('tool: reminder fires', async () => { const when = new Date(Date.now() + 500); const iso = new Date(when.getTime() - when.getTimezoneOffset() * 60000).toISOString().slice(0, 19); await tools.run('reminder_add', { text: 'stand up', when: iso }); await new Promise((r) => setTimeout(r, 900)); tools.checkReminders(); assert.ok(said.some((x) => /Reminder: stand up/.test(x))); });
  await t('tool: past reminder rejected', async () => assert.match(await tools.run('reminder_add', { text: 'x', when: '2001-01-01T00:00' }), /passed/));

  // fake servers
  const seen = [];
  const claude = http.createServer((req, res) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => {
    const j = JSON.parse(b); seen.push({ headers: req.headers, body: j });
    const last = j.messages[j.messages.length - 1];
    res.setHeader('content-type', 'application/json');
    if (req.headers['x-api-key'] !== 'sk-test') { res.statusCode = 401; return res.end(JSON.stringify({ error: { message: 'invalid x-api-key' } })); }
    if (typeof last.content === 'string') {
      if (/notepad/.test(last.content)) return res.end(JSON.stringify({ content: [{ type: 'text', text: 'On it.' }, { type: 'tool_use', id: 'tu1', name: 'note_add', input: { text: 'from claude' } }], usage: { input_tokens: 100, output_tokens: 20 } }));
      return res.end(JSON.stringify({ content: [{ type: 'text', text: 'Hello there.' }], usage: { input_tokens: 50, output_tokens: 5 } }));
    }
    res.end(JSON.stringify({ content: [{ type: 'text', text: 'Saved your note.' }], usage: { input_tokens: 120, output_tokens: 6 } }));
  }); }).listen(0);
  await new Promise((r) => claude.once('listening', r)); process.env.WORX_ANTHROPIC_URL = 'http://127.0.0.1:' + claude.address().port;
  const brain = new Brain(store, tools);
  await t('claude: no key message', async () => { assert.match(await brain.ask('hi'), /API key first/); });
  store.setKey('sk-test');
  await t('claude: plain answer + headers', async () => { assert.strictEqual(await brain.ask('hi'), 'Hello there.'); assert.strictEqual(seen[0].headers['anthropic-version'], '2023-06-01'); assert.ok(seen[0].body.tools.length >= 15); });
  await t('claude: tool loop', async () => { assert.strictEqual(await brain.ask('open notepad'), 'Saved your note.'); assert.match(await tools.run('note_list', {}), /from claude/); });
  await t('usage counted', () => assert.strictEqual(store.usageToday().total, 55 + 120 + 126));
  await t('claude: bad key', async () => { store.setKey('wrong'); assert.match(await brain.ask('hi'), /rejected the API key/); store.setKey('sk-test'); });
  await t('claude: history valid after error', () => { assert.ok(brain.history.length === 0 || (brain.history[0].role === 'user' && typeof brain.history[0].content === 'string')); });
  await t('claude: daily cap', async () => { store.saveSettings({ dailyTokenCap: 1000 }); store.addUsage(2000, 0); const n = seen.length; assert.match(await brain.ask('hi'), /limit/); assert.strictEqual(seen.length, n); store.saveSettings({ dailyTokenCap: 300000 }); });
  claude.close();

  const ollama = http.createServer((req, res) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => {
    const j = JSON.parse(b); res.setHeader('content-type', 'application/json');
    const last = j.messages[j.messages.length - 1];
    if (last.role === 'tool') return res.end(JSON.stringify({ message: { role: 'assistant', content: 'Timer started.' }, prompt_eval_count: 10, eval_count: 3 }));
    if (/timer/.test(last.content)) return res.end(JSON.stringify({ message: { role: 'assistant', content: '', tool_calls: [{ function: { name: 'timer_set', arguments: { seconds: 30, label: 'pasta' } } }] }, prompt_eval_count: 10, eval_count: 3 }));
    res.end(JSON.stringify({ message: { role: 'assistant', content: 'Local hello.' }, prompt_eval_count: 5, eval_count: 2 }));
  }); }).listen(0);
  await new Promise((r) => ollama.once('listening', r));
  store.saveSettings({ brain: 'ollama', ollamaUrl: 'http://127.0.0.1:' + ollama.address().port });
  const b2 = new Brain(store, tools);
  await t('ollama: plain', async () => assert.strictEqual(await b2.ask('hello'), 'Local hello.'));
  await t('ollama: tool loop', async () => { assert.strictEqual(await b2.ask('set a pasta timer'), 'Timer started.'); assert.match(await tools.run('timer_list', {}), /pasta/); });
  ollama.close();
  await t('ollama: unreachable message', async () => { store.saveSettings({ ollamaUrl: 'http://127.0.0.1:1' }); assert.match(await new Brain(store, tools).ask('hi'), /cannot reach Ollama/); });
  for (const x of tools.timers.values()) clearTimeout(x.t);
  console.log(`${pass} passed`); process.exit(process.exitCode || 0);
})();
