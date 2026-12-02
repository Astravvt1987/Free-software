// Real window: setup card, settings, typed chat through a fake Claude server, wake-word routing, confirm flow.
const http = require('http'); const assert = require('assert');
module.exports = async ({ ev, shot, sleep, waitFor }) => {
  const srv = http.createServer((req, res) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => { const j = JSON.parse(b); const last = j.messages[j.messages.length - 1]; res.setHeader('content-type', 'application/json');
    if (typeof last.content === 'string' && /create a file/.test(last.content)) return res.end(JSON.stringify({ content: [{ type: 'tool_use', id: 'x1', name: 'file_create', input: { path: require('os').tmpdir() + '/wv-test-docs/hello.txt', content: 'hi' } }], usage: { input_tokens: 10, output_tokens: 5 } }));
    if (typeof last.content !== 'string') return res.end(JSON.stringify({ content: [{ type: 'text', text: 'All done.' }], usage: { input_tokens: 10, output_tokens: 2 } }));
    res.end(JSON.stringify({ content: [{ type: 'text', text: 'Hello, I am working.' }], usage: { input_tokens: 10, output_tokens: 4 } })); }); }).listen(0);
  await new Promise((r) => srv.once('listening', r)); process.env.WORX_ANTHROPIC_URL = 'http://127.0.0.1:' + srv.address().port;
  require('fs').mkdirSync(require('os').tmpdir() + '/wv-test-docs', { recursive: true });

  await waitFor(`document.querySelector('#setup') && !document.querySelector('#setup').hidden`, 'setup card');
  const items = await ev(`[...document.querySelectorAll('#setupList li')].map(l=>l.textContent.trim())`);
  console.log(items); assert.ok(items.some((t) => /API key/.test(t)) && items.some((t) => /Speech model/.test(t)));
  await shot('setup');

  await ev(`document.querySelector('#btnSettings').click()`); await waitFor(`!document.querySelector('#panel').hidden`, 'settings');
  await ev(`(()=>{const k=document.querySelector('#sKey');k.value='sk-test';document.querySelector('#sKeySave').click()})()`); await sleep(500);
  await ev(`(()=>{const f=document.querySelector('#sWake');f.value='Computer';f.dispatchEvent(new Event('change'))})()`); await sleep(400);
  await shot('settings');
  await ev(`document.querySelector('#panelClose').click()`);
  const s = await ev(`window.voice.getSettings()`); assert.ok(s.hasKey); assert.strictEqual(s.wakeWord, 'computer');

  // wake routing
  await ev(`window.__voice.heard('what a lovely day')`); await sleep(300);
  assert.strictEqual(await ev(`window.__voice.log().filter(l=>l.who==='you').length`), 0, 'no wake word => ignored');
  await ev(`void window.__voice.heard('Computer, hello there')`);
  await waitFor(`window.__voice.log().some(l=>l.who==='bot'&&/I am working/.test(l.text))`, 'bot reply');
  await shot('chat');

  await ev(`window.voice.setSettings({folders:[${JSON.stringify(require('os').tmpdir() + '/wv-test-docs')}]})`);
  // confirm flow by voice (follow-up window means no wake word needed)
  await sleep(3500);
  await ev(`void window.__voice.say('please create a file')`);
  await waitFor(`!document.querySelector('#confirmBox').hidden`, 'confirm box');
  await shot('confirm');
  await ev(`window.__voice.heard('yes please')`);
  await waitFor(`window.__voice.log().some(l=>l.who==='bot'&&/All done/.test(l.text))`, 'after confirm');
  assert.ok(require('fs').existsSync(require('os').tmpdir() + '/wv-test-docs/hello.txt') === true, 'file created after yes'); 
  console.log('log:', JSON.stringify(await ev(`window.__voice.log()`)));
  srv.close();
};
