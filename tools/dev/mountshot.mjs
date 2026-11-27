/* node tools/dev/mountshot.mjs <map> <outprefix> [vehKind=btr] [frames=8] - in-game frames of one man climbing on (all runtime layers on) */
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const root = new URL('../..', import.meta.url).pathname;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css' };
const server = http.createServer((req, res) => { const p = path.join(root, decodeURIComponent(req.url.split('?')[0])); if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(res); });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const [map = 'city', out = 'ms', kind = 'btr', nF = '8'] = process.argv.slice(2);
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--js-flags=--max-old-space-size=4096'] });
const p = await b.newPage({ viewport: { width: 1000, height: 1000 } });
await p.addInitScript(() => { localStorage.setItem('smo_noaudio', '1'); });
p.on('pageerror', e => console.log('ERR', e.message));
await p.goto(`http://127.0.0.1:${server.address().port}/index.html?autostart&quality=medium&map=${map}`);
await p.waitForFunction(() => window.game?.phase === 'deploy', null, { timeout: 500000 });
await p.evaluate(() => { for (const e of document.querySelectorAll('#hud, .hud, #dock, #topbar, .dock, #deploy-bar')) e.style.display = 'none'; });
const info = await p.evaluate((kind) => {
  const q = game.squads.find(q => q.side === 'player' && q.mounted && q.carrier?.kind === kind); if (!q) return null;
  game.startBattle(); window.__q = q; window.__v = q.carrier; q.dismount();
  for (let i = 0; i < 300; i++) game.update(0.05);
  for (const s of q.soldiers) { s.goal = null; s.path = null; }
  for (let i = 0; i < 100; i++) game.update(0.05);
  q.orderMount(window.__v);
  for (let i = 0; i < 400; i++) { game.update(0.05); const s = q.soldiers.find(s => s.mounting && s.jumpT > 0 && /^mount_deck/.test(s.jumpClip || '')); if (s) { window.__s = s; return { clip: s.jumpClip, T: s.jumpT }; } }
  return JSON.stringify(q.soldiers.map(s => [s.mounting, s.jumpClip, s.aboard, s.state, !!s.mountE]));
}, kind);
console.log(JSON.stringify(info));
if (info && info.T) {
  const n = +nF; const YAWOFF = +(process.env.YAW || 0.5);
  for (let i = 0; i < n; i++) {
    const img = await p.evaluate(([k, n, YAWOFF]) => {
      const s = __s, v = __v, tgt = (s.jumpTot) * k / (n - 1) - 0.02;
      while (s.jumpTot - s.jumpT < tgt && s.jumpT > 0) game.update(0.025);
      const c = game.cam, h = v.heading + Math.PI / 2 + 0.5;
      c.tFocus.set(s.pos.x, 0, s.pos.z); c.focus.copy(c.tFocus); c.tFocus.y = c.focus.y = s.pos.y + 1; c.tDist = c.dist = 2.4; c.tPitch = c.pitch = 0.18; c.tYaw = c.yaw = Math.atan2(s.pos.x - v.pos.x, s.pos.z - v.pos.z) + YAWOFF;
      game.renderer.render(0.016, performance.now() / 1000); game.renderer.render(0.016, performance.now() / 1000);
      return game.renderer.r.domElement.toDataURL('image/jpeg', 0.85);
    }, [i, n, YAWOFF]);
    fs.writeFileSync(`${out}_${i}.jpg`, Buffer.from(img.split(',')[1], 'base64'));
  }
}
await b.close(); server.close();
