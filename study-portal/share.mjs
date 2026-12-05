// npm run share
// Starts the site on this computer (using the free local Ollama app) and opens a
// public https link with a free Cloudflare tunnel. Keep this window open while you use it.
import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const envFile = path.join(here, '.env');
if (!existsSync(envFile)) {
  console.error('\n  Missing .env file. Copy .env.example to .env and set CHAT_PASSWORD first.\n');
  process.exit(1);
}
process.loadEnvFile(envFile);
const port = process.env.PORT || '3000';
const ollamaHost = (process.env.OLLAMA_HOST || 'http://127.0.0.1:11434').replace(/\/+$/, '');

function findExe(name, candidates) {
  const dirs = (process.env.PATH || '').split(path.delimiter);
  for (const d of dirs) for (const ext of ['.exe', '']) if (existsSync(path.join(d, name + ext))) return path.join(d, name + ext);
  return candidates.find(existsSync);
}
const localApp = process.env.LOCALAPPDATA || '';
const ollamaExe = findExe('ollama', [path.join(localApp, 'Programs', 'Ollama', 'ollama.exe')]);
const cloudflaredExe = findExe('cloudflared', [
  'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe',
  'C:\\Program Files\\cloudflared\\cloudflared.exe',
  path.join(localApp, 'Microsoft', 'WinGet', 'Links', 'cloudflared.exe'),
]);

const wait = ms => new Promise(r => setTimeout(r, ms));
async function ollamaUp() {
  try { return (await fetch(ollamaHost + '/api/tags', {signal: AbortSignal.timeout(2000)})).ok; } catch { return false; }
}

const children = [];
const stopAll = () => { for (const c of children) try { c.kill(); } catch {} process.exit(0); };
process.on('SIGINT', stopAll);
process.on('SIGTERM', stopAll);

// 1. Ollama
if (!(await ollamaUp())) {
  if (!ollamaExe) { console.error('\n  Ollama is not installed. Get it from https://ollama.com/download\n'); process.exit(1); }
  console.log('Starting Ollama…');
  spawn(ollamaExe, ['serve'], {detached: true, stdio: 'ignore', windowsHide: true}).unref();
  for (let i = 0; i < 30 && !(await ollamaUp()); i++) await wait(1000);
  if (!(await ollamaUp())) { console.error('\n  Ollama did not start. Open the Ollama app and try again.\n'); process.exit(1); }
}
const {models = []} = await (await fetch(ollamaHost + '/api/tags')).json();
const model = process.env.OLLAMA_MODEL || 'gemma3';
if (!models.some(m => m.name === model || m.name === model + ':latest')) {
  console.log(`\n  The model "${model}" is not downloaded yet. Run:  ollama pull ${model}\n`);
}

// 2. The site
const site = spawn(process.execPath, ['server.mjs'], {cwd: here, stdio: ['ignore', 'pipe', 'inherit'], env: {...process.env, PORT: port}});
children.push(site);
site.stdout.pipe(process.stdout);
site.on('exit', code => { console.error(`Site stopped (code ${code}).`); stopAll(); });
for (let i = 0; i < 30; i++) {
  try { if ((await fetch(`http://127.0.0.1:${port}/healthz`)).ok) break; } catch {}
  await wait(500);
}

// 3. Public link
if (!cloudflaredExe) {
  console.log(`\n  Site running at http://localhost:${port}`);
  console.log('  For a public link install Cloudflare Tunnel:  winget install Cloudflare.cloudflared\n');
} else {
  const tunnel = spawn(cloudflaredExe, ['tunnel', '--no-autoupdate', '--url', `http://localhost:${port}`], {stdio: ['ignore', 'pipe', 'pipe']});
  children.push(tunnel);
  let shown = false;
  const watch = data => {
    const url = String(data).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)?.[0];
    if (url && !shown) {
      shown = true;
      console.log('\n  ================================================================');
      console.log(`   On this PC:   http://localhost:${port}`);
      console.log(`   Public link:  ${url}`);
      console.log('   Keep this window open. Press Ctrl+C to stop.');
      console.log('  ================================================================\n');
    }
  };
  tunnel.stdout.on('data', watch);
  tunnel.stderr.on('data', watch);
  tunnel.on('exit', code => console.error(`Tunnel stopped (code ${code}). The site still works at http://localhost:${port}`));
}
