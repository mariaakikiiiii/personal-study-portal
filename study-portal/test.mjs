import {test} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {once} from 'node:events';

// A fake Ollama server: /api/tags, /api/show and a streaming /api/chat.
function mockOllama() {
  const state = {received: null, fail: 0};
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const b of req) raw += b;
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/api/tags') return res.end(JSON.stringify({models: [{name: 'gemma3:latest', details: {parameter_size: '4.3B'}}, {name: 'textonly:latest'}]}));
    if (req.url === '/api/show') {
      const {model} = JSON.parse(raw);
      return res.end(JSON.stringify({capabilities: model.startsWith('textonly') ? ['completion'] : ['completion', 'vision']}));
    }
    if (req.url === '/api/chat') {
      state.received = JSON.parse(raw);
      if (state.fail) { state.fail--; res.statusCode = state.failStatus || 404; return res.end(JSON.stringify({error: 'model not found'})); }
      res.setHeader('Content-Type', 'application/x-ndjson');
      for (const word of ['Test ', 'explanation']) res.write(JSON.stringify({message: {role: 'assistant', content: word}, done: false}) + '\n');
      return res.end(JSON.stringify({message: {role: 'assistant', content: ''}, done: true, eval_count: 2, eval_duration: 1e9, total_duration: 2e9}) + '\n');
    }
    res.statusCode = 404;
    res.end('{}');
  });
  return {server, state};
}

async function readStream(r) {
  const lines = (await r.text()).trim().split('\n').map(l => JSON.parse(l));
  return {lines, text: lines.filter(l => l.type === 'delta').map(l => l.text).join(''), done: lines.find(l => l.type === 'done')};
}

test('password boundary, models, streaming chat, uploads, history, regenerate and logout', async () => {
  const {server, state} = mockOllama();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const child = spawn(process.execPath, ['server.mjs'], {
    env: {...process.env, PORT: '3098', NODE_ENV: 'test', CHAT_PASSWORD: 'test-only-long-password', OLLAMA_API_KEY: '', OLLAMA_HOST: `http://127.0.0.1:${server.address().port}`, OLLAMA_MODEL: 'gemma3'},
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    await Promise.race([once(child.stdout, 'data'), new Promise((_, reject) => setTimeout(() => reject(Error('Server startup timeout')), 10000).unref())]);
    const base = 'http://127.0.0.1:3098';
    const headers = {'X-Study-Request': '1', 'Content-Type': 'application/json'};

    assert.equal((await fetch(base + '/api/chat', {method: 'POST', headers, body: '{}'})).status, 401);
    assert.equal((await fetch(base + '/api/status')).status, 401);
    assert.equal((await fetch(base + '/api/login', {method: 'POST', headers, body: JSON.stringify({password: 'wrong'})})).status, 401);
    assert.equal((await fetch(base + '/api/login', {method: 'POST', headers: {...headers, Origin: 'https://other.example'}, body: '{}'})).status, 403);

    let r = await fetch(base + '/api/login', {method: 'POST', headers, body: JSON.stringify({password: 'test-only-long-password'})});
    assert.equal(r.status, 200);
    assert.match(r.headers.get('set-cookie'), /HttpOnly/);
    const cookie = r.headers.get('set-cookie').split(';')[0];
    const auth = {'X-Study-Request': '1', Cookie: cookie};

    // Status lists the local models
    const status = await (await fetch(base + '/api/status', {headers: {Cookie: cookie}})).json();
    assert.equal(status.ok, true);
    assert.equal(status.mode, 'local');
    assert.deepEqual(status.models.map(m => m.name), ['gemma3:latest', 'textonly:latest']);
    assert.equal(status.defaultInstalled, true);

    // Streaming chat with a text attachment, course context and a study mode
    let form = new FormData();
    form.append('message', 'Explain');
    form.append('course', 'gin421');
    form.append('courseName', 'GIN421 – Operating Systems');
    form.append('mode', 'quiz');
    form.append('files', new Blob(['study attachment']), 'notes.txt');
    r = await fetch(base + '/api/chat', {method: 'POST', headers: auth, body: form});
    assert.equal(r.status, 200);
    let out = await readStream(r);
    assert.equal(out.text, 'Test explanation');
    assert.equal(out.done.stats.tokens, 2);
    assert.equal(state.received.stream, true);
    assert.equal(state.received.model, 'gemma3');
    assert.match(state.received.messages.at(-1).content, /study attachment/);
    assert.match(state.received.messages[0].content, /GIN421/);
    assert.match(state.received.messages[0].content, /multiple-choice/);

    // Image goes to a vision model
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==', 'base64');
    form = new FormData();
    form.append('message', 'Read diagram');
    form.append('course', 'gin421');
    form.append('files', new Blob([png]), 'image.png');
    r = await fetch(base + '/api/chat', {method: 'POST', headers: auth, body: form});
    assert.equal(r.status, 200);
    await readStream(r);
    assert.equal(state.received.messages.at(-1).images.length, 1);
    assert.equal(state.received.messages.length, 4); // system + first exchange + new question

    // ...but is refused for a text-only model
    form = new FormData();
    form.append('message', 'Read');
    form.append('model', 'textonly:latest');
    form.append('files', new Blob([png]), 'image.png');
    r = await fetch(base + '/api/chat', {method: 'POST', headers: auth, body: form});
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, /cannot read images/);

    // Fake file type is rejected
    form = new FormData();
    form.append('message', 'Read');
    form.append('files', new Blob(['not a png']), 'bad.png');
    assert.equal((await fetch(base + '/api/chat', {method: 'POST', headers: auth, body: form})).status, 400);

    // Missing model gives a helpful message
    state.fail = 1;
    form = new FormData();
    form.append('message', 'Hi');
    r = await fetch(base + '/api/chat', {method: 'POST', headers: auth, body: form});
    assert.equal(r.status, 502);
    assert.match((await r.json()).error, /ollama pull gemma3/);

    // Paid-only model (402) explains the plan problem
    state.fail = 1;
    state.failStatus = 402;
    form = new FormData();
    form.append('message', 'Hi');
    r = await fetch(base + '/api/chat', {method: 'POST', headers: auth, body: form});
    assert.equal(r.status, 502);
    assert.match((await r.json()).error, /paid plan/);
    state.failStatus = 0;

    // History is kept per course
    let h = await (await fetch(base + '/api/history?course=gin421', {headers: {Cookie: cookie}})).json();
    assert.equal(h.messages.length, 4);
    assert.deepEqual(h.messages[0].files, ['notes.txt']);
    assert.equal(h.messages[0].content, 'Explain');
    h = await (await fetch(base + '/api/history?course=general', {headers: {Cookie: cookie}})).json();
    assert.equal(h.messages.length, 0);

    // Regenerate replaces the last answer instead of adding a new exchange
    form = new FormData();
    form.append('course', 'gin421');
    form.append('regenerate', '1');
    r = await fetch(base + '/api/chat', {method: 'POST', headers: auth, body: form});
    assert.equal(r.status, 200);
    await readStream(r);
    assert.equal(state.received.messages.at(-1).images.length, 1);
    h = await (await fetch(base + '/api/history?course=gin421', {headers: {Cookie: cookie}})).json();
    assert.equal(h.messages.length, 4);

    r = await fetch(base + '/api/reset', {method: 'POST', headers: {...headers, Cookie: cookie}, body: JSON.stringify({course: 'gin421'})});
    assert.equal(r.status, 200);
    h = await (await fetch(base + '/api/history?course=gin421', {headers: {Cookie: cookie}})).json();
    assert.equal(h.messages.length, 0);

    r = await fetch(base + '/api/logout', {method: 'POST', headers: {...headers, Cookie: cookie}, body: '{}'});
    assert.equal(r.status, 200);
    assert.equal((await fetch(base + '/api/chat', {method: 'POST', headers: {...headers, Cookie: cookie}, body: '{}'})).status, 401);
  } finally {
    child.kill();
    server.close();
  }
});
