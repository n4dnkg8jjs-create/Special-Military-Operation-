// gore video: a burst beside a man, the sim stepped at 1/30 s, a slow camera push-in, frames -> <out>/f_NNNN.jpg (ffmpeg them).
// node tools/dev/gorevideo.mjs <map> <outdir> [seconds]   env SMOKE_OFF=<s>: hide the smoke after s seconds (test footage only)
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module'; let _pw; try { _pw = createRequire(import.meta.url)('playwright'); } catch { _pw = createRequire('/opt/npm-tools/node_modules/')('playwright'); } const { chromium } = _pw;
const root = new URL('../..', import.meta.url).pathname;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css' };
const server = http.createServer((req, res) => { const p = path.join(root, decodeURIComponent(req.url.split('?')[0])); if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(res); });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const [map = 'farmland', outDir, secs = '8'] = process.argv.slice(2); fs.mkdirSync(outDir, { recursive: true });
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--js-flags=--max-old-space-size=4096'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
await p.addInitScript(() => { localStorage.setItem('smo_noaudio', '1'); });
p.on('pageerror', e => console.log('ERR', e.message));
await p.goto(`http://127.0.0.1:${server.address().port}/index.html?autostart&quality=${process.env.Q || 'medium'}&map=${map}`);
await p.waitForFunction(() => window.game?.phase === 'deploy', null, { timeout: 500000 });
await p.evaluate(() => { for (const e of document.querySelectorAll('#hud, .hud, #dock, #topbar, .dock, #deploy-bar, .toast, #alerts')) e.style.display = 'none'; game.startBattle(); });
for (let i = 0; i < 20; i++) await p.evaluate(() => game.update(0.05));
await p.evaluate(() => {
  const sq = game.squads.find(q => q.side === 'player' && q.soldiers.filter(s => s.alive && !s.inside && !s.inBuilding && !s.aboard && /^ak/.test(s.weaponKey || '')).length >= 3);
  const s = sq.soldiers.find(s => s.alive && !s.inside && !s.inBuilding && !s.aboard && /^ak/.test(s.weaponKey || '')) || sq.soldiers.find(s => s.alive && !s.inside && !s.inBuilding && !s.aboard);
  /* a lone man: everyone else within 30 m is moved 40 m off (test staging) */
  for (const q of game.squads) for (const m of q.soldiers) if (m !== s && m.alive && !m.inside && m.pos.distanceTo(s.pos) < 30) { m.pos.x += 40; m.path = null; m.sync?.(); }
  window.__v = { s, T: s.model.getObjectByName('Spine').getWorldPosition(s.pos.clone()), t: 0 };
  game.city.clearPlants(s.pos.x, s.pos.z, 3);
});
const fps = 30, pre = 0.6, N = Math.round(+secs * fps), smokeOff = +(process.env.SMOKE_OFF || 99);
for (let f = 0; f < N; f++) {
  const img = await p.evaluate(([f, fps, pre, smokeOff]) => {
    const V = window.__v, s = V.s, t = f / fps, dt = 1 / fps;
    if (f === Math.round(pre * fps)) {
      const at = s.pos.clone(); at.x += +(window.__dist || 0.6); at.y = game.city.groundHeight(at.x, at.z) + 0.2;
      const n0 = game.gore.gibs.length; game.combat.explode(at, 2.0, null, [120, 300], 9);
      if (!game.gore.gibs.slice(n0).some(g => g.rope)) game.gore.eviscerate(s, at, 0.4);   /* (make sure THIS man is opened) */
    }
    const c = game.cam; c.tFocus.set(V.T.x, 0, V.T.z); c.focus.copy(c.tFocus); c.tDist = c.dist = 4; c.tPitch = c.pitch = 0.5;   /* (the RTS camera decides who is drawn / animated near) */
    game.update(dt);
    /* camera: follows the body (and the spilled organs) with a lag, slow orbit + push-in */
    const P = s.model.getObjectByName('Spine').getWorldPosition(s.pos.clone()), orgs = game.gore.gibs.filter(g => !g.cutLocal && g.rope);
    V.T.lerp(P, 1 - Math.exp(-dt * 6));
    if (f % 5 === 0) game.city.clearPlants(V.T.x, V.T.z, 4);   /* (test staging: no stubble between the lens and the body) */
    const k = Math.min(1, t / 6), e = k * k * (3 - 2 * k), yaw = 0.5 + 1.0 * e, pitch = 0.5 + 0.35 * e, d = 3.6 - 1.5 * e;
    const cm = game.renderer.camera; cm.near = 0.03; cm.updateProjectionMatrix();
    cm.position.set(V.T.x + Math.sin(yaw) * Math.cos(pitch) * d, V.T.y + Math.sin(pitch) * d, V.T.z + Math.cos(yaw) * Math.cos(pitch) * d); cm.lookAt(V.T); cm.updateMatrixWorld();
    game.fx.smoke.mesh.visible = t < smokeOff;
    game.renderer.render(dt, performance.now() / 1000);
    return game.renderer.r.domElement.toDataURL('image/jpeg', 0.9);
  }, [f, fps, pre, smokeOff]);
  fs.writeFileSync(`${outDir}/f_${String(f).padStart(4, '0')}.jpg`, Buffer.from(img.split(',')[1], 'base64'));
  if (f % 30 === 0) console.log('frame', f, '/', N);
}
console.log(JSON.stringify(await p.evaluate(() => ({ gibs: game.gore.gibs.length, organs: game.gore.gibs.filter(g => !g.cutLocal).length, cut: [...(window.__v.s.gore?.cut || [])], drops: game.gore.drops.length }))));
await b.close(); server.close();
