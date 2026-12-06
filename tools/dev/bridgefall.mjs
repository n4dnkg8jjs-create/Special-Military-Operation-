import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module'; let _pw; try { _pw = createRequire(import.meta.url)('playwright'); } catch { _pw = createRequire('/opt/npm-tools/node_modules/')('playwright'); } const { chromium } = _pw;
const root = new URL('../..', import.meta.url).pathname;   /* repo root */
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css' };
const server = http.createServer((req, res) => { const p = path.join(root, decodeURIComponent(req.url.split('?')[0])); if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(res); });
await new Promise(r => server.listen(0, '127.0.0.1', r));
// bridges v4 check: node tools/dev/bridgefall.mjs <outprefix> [bridge index] [yaw]  - collapses a river-map bridge with a vehicle
// parked on it, steps the fall in fixed 0.05 s steps (game paused) and writes frames <out>_<t>.jpg
const out = process.argv[2], bi = +(process.argv[3] || 0), yaw = +(process.argv[4] || 0.9);
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--js-flags=--max-old-space-size=4096'] });
const p = await b.newPage({ viewport: { width: 1100, height: 620 } });
await p.addInitScript(() => { localStorage.setItem('smo_noaudio', '1'); });
p.on('pageerror', e => console.log('ERR', e.message));
await p.goto(`http://127.0.0.1:${server.address().port}/index.html?autostart&quality=${process.env.Q || 'medium'}&map=${process.env.MAP || 'river'}`);
await p.waitForFunction(() => window.game?.phase === 'deploy', null, { timeout: 500000 });
await p.evaluate(() => { for (const e of document.querySelectorAll('#hud, .hud, #dock, #topbar, .dock, #deploy-bar')) e.style.display = 'none'; game.startBattle(); });
const info = await p.evaluate(([bi, yaw, dist, pitch]) => {
  const B = game.city.bridges, br = B.list[bi]; game.paused = true;
  const v = game.vehicles.find(v => !v.destroyed && v.def.wheeled) || game.vehicles[0];
  const a = br.half * 0.45; v.pos.set(br.x + br.ux * a, br.deckY, br.z + br.uz * a); v.heading = Math.atan2(br.ux, br.uz); v.path = null; v.halt?.(); v.sync();
  const c = game.cam; c.tFocus.set(br.x, br.bedY + 1, br.z); c.focus.copy(c.tFocus); c.tDist = c.dist = dist; c.tPitch = c.pitch = pitch; c.tYaw = c.yaw = Math.atan2(br.ux, br.uz) + yaw;
  return { n: B.list.length, span: br.span, half: br.half, bed: br.bedY, P: br.P, veh: v.def.asset };
}, [bi, yaw, +(process.env.DIST || 24), +(process.env.PITCH || 0.2)]);
console.log(JSON.stringify(info));
const shot = async (tag) => { const img = await p.evaluate(() => { game.renderer.render(0.016, performance.now() / 1000); return game.renderer.r.domElement.toDataURL('image/jpeg', 0.85); }); fs.writeFileSync(`${out}_${tag}.jpg`, Buffer.from(img.split(',')[1], 'base64')); };
await p.waitForTimeout(1500); await shot('0');
await p.evaluate((bi) => game.city.collapseBridge(bi), bi);
let t = 0; const at = (process.env.T || '0.25,0.45,0.65,0.9,1.5,3').split(',').map(Number);
for (const T of at) {
  const r = await p.evaluate(([t, T]) => { const B = game.city.bridges, br = B.list[0]; while (t < T - 1e-6) { B.tick(0.05); game.fx.update(0.05, game.cam.camera?.position); t += 0.05; } const TT = B.city.terrain, dbg = br.halves.map(h => { const th = h.th + 0.01, sn = Math.sin(th), cs = Math.cos(th), L = br.half - 0.02; let hit = null; for (let u = 1.2; u < L + 0.37; u += 0.75) { const uu = Math.min(u, L), X = h.sd * (br.half - uu * cs), Y = br.P - uu * sn; for (const Z of [-br.Wd / 2 + 0.3, 0, br.Wd / 2 - 0.3]) { const w = B.world(br, X, Z), gy = TT.heightAt(w[0], w[1]); if (gy < br.P - 0.1 && Y < gy - h.sink) hit ||= [uu.toFixed(2), X.toFixed(2), Z.toFixed(2), Y.toFixed(2), gy.toFixed(2)]; } } return hit; });
  return [t, br.halves.map(h => [h.th.toFixed(3), h.rest, h.hits, h.sink.toFixed(2)]), dbg]; }, [t, T]);
  t = r[0]; console.log(T, JSON.stringify(r[1]), JSON.stringify(r[2])); await shot(String(T));
}
await b.close(); server.close();
