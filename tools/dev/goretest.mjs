// gore test: a burst Z ~ 0.4-1.2 next to men in the open, steps the sim, screenshots. node tools/dev/goretest.mjs <map> <out> [radius] [dist]
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module'; let _pw; try { _pw = createRequire(import.meta.url)('playwright'); } catch { _pw = createRequire('/opt/npm-tools/node_modules/')('playwright'); } const { chromium } = _pw;
const root = new URL('../..', import.meta.url).pathname;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css' };
const server = http.createServer((req, res) => { const p = path.join(root, decodeURIComponent(req.url.split('?')[0])); if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(res); });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const [map, out, rad = '9', dist = '1.2'] = process.argv.slice(2);
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--js-flags=--max-old-space-size=4096'] });
const p = await b.newPage({ viewport: { width: 1100, height: 620 } });
await p.addInitScript(() => { localStorage.setItem('smo_noaudio', '1'); });
p.on('pageerror', e => console.log('ERR', e.message)); p.on('console', m => { if (m.type() === 'error') console.log('CONSOLE', m.text()); });
await p.goto(`http://127.0.0.1:${server.address().port}/index.html?autostart&quality=medium&map=${map}`);
console.log('loading'); await p.waitForFunction(() => window.game?.phase === 'deploy', null, { timeout: 500000 }); console.log('deploy');
await p.evaluate(() => { for (const e of document.querySelectorAll('#hud, .hud, #dock, #topbar, .dock, #deploy-bar')) e.style.display = 'none'; game.startBattle(); });
for (let i = 0; i < 20; i++) await p.evaluate(() => game.update(0.05)); console.log('battle');
const info = await p.evaluate(([rad, dist]) => {
  const sq = game.squads.find(q => q.side === 'player' && q.soldiers.filter(s => s.alive && !s.inside && !s.inBuilding && !s.aboard).length >= 3);
  const s = sq.soldiers.find(s => s.alive && !s.inside && !s.inBuilding && !s.aboard);
  const at = s.pos.clone(); at.x += dist; at.y = game.city.groundHeight(at.x, at.z) + 0.2;
  const c = game.cam; c.tFocus.set(s.pos.x, 0, s.pos.z); c.focus.copy(c.tFocus); c.tDist = c.dist = 7; c.tPitch = c.pitch = 0.45; c.tYaw = c.yaw = 0.6;
  for (let i = 0; i < 3; i++) game.update(0.05);
  game.combat.explode(at, 2.0, null, [120, 300], +rad);
  window.__goreS = s;
  return { name: s.name, state: s.state, gibs: game.gore.gibs.length, cut: s.gore ? [...s.gore.cut] : null, drops: game.gore.drops.length };
}, [+rad, +dist]);
console.log(JSON.stringify(info));
const shots = [[0.3, 'body', 6], [4, 'body', 3.2], [4, 'gib', 2.2], [4, 'gib2', 2.2]];
let t = 0, k = 0;
for (const [ts, what, dist] of shots) {
  while (t < ts) { await p.evaluate(() => game.update(0.05)); t += 0.05; }
  const img = await p.evaluate(([what, dist]) => {
    const s = window.__goreS, c = game.cam, G = game.gore.gibs, o = what === 'gib' ? G[0]?.obj : what === 'gib2' ? (G[1] || G[0])?.obj : null;
    const hp = s.model.getObjectByName('Spine').getWorldPosition(new s.pos.constructor()), P = o ? o.position : hp;
    c.tFocus.set(P.x, P.y, P.z); c.focus.copy(c.tFocus); c.tDist = c.dist = dist; c.tPitch = c.pitch = 0.55; c.tYaw = c.yaw = 0.9;
    game.renderer.render(0.016, performance.now() / 1000); game.renderer.render(0.016, performance.now() / 1000); return game.renderer.r.domElement.toDataURL('image/jpeg', 0.9); }, [what, dist]);
  fs.writeFileSync(`${out}_${k++}.jpg`, Buffer.from(img.split(',')[1], 'base64'));
}
console.log(JSON.stringify(await p.evaluate(() => ({ gibs: game.gore.gibs.map(g => [g.asleep, g.obj.position.toArray().map(v => +v.toFixed(2)), +(g.obj.position.y - game.city.groundHeight(g.obj.position.x, g.obj.position.z)).toFixed(3)]), drops: game.gore.drops.length }))));
await b.close(); server.close();
