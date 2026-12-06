// gore test: a burst Z ~ 0.4-1.2 next to men in the open, steps the sim, screenshots. node tools/dev/goretest.mjs <map> <out> [radius] [dist]
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module'; let _pw; try { _pw = createRequire(import.meta.url)('playwright'); } catch { _pw = createRequire('/opt/npm-tools/node_modules/')('playwright'); } const { chromium } = _pw;
const root = new URL('../..', import.meta.url).pathname;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css' };
const server = http.createServer((req, res) => { const p = path.join(root, decodeURIComponent(req.url.split('?')[0])); if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(res); });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const [map, out, rad = '9', dist = '1.2'] = process.argv.slice(2);
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--js-flags=--max-old-space-size=4096'] });
const p = await b.newPage({ viewport: { width: 1400, height: 800 } });
await p.addInitScript(() => { localStorage.setItem('smo_noaudio', '1'); });
p.on('pageerror', e => console.log('ERR', e.message)); p.on('console', m => { if (m.type() === 'error') console.log('CONSOLE', m.text()); });
await p.goto(`http://127.0.0.1:${server.address().port}/index.html?autostart&quality=medium&map=${map}`);
console.log('loading'); await p.waitForFunction(() => window.game?.phase === 'deploy', null, { timeout: 500000 }); console.log('deploy');
await p.evaluate(() => { for (const e of document.querySelectorAll('#hud, .hud, #dock, #topbar, .dock, #deploy-bar')) e.style.display = 'none'; game.startBattle(); });
for (let i = 0; i < 20; i++) await p.evaluate(() => game.update(0.05)); console.log('battle');
const info = await p.evaluate(([rad, dist, org]) => {
  const sq = game.squads.find(q => q.side === 'player' && q.soldiers.filter(s => s.alive && !s.inside && !s.inBuilding && !s.aboard).length >= 3);
  const s = sq.soldiers.find(s => s.alive && !s.inside && !s.inBuilding && !s.aboard);
  const at = s.pos.clone(); at.x += dist; at.y = game.city.groundHeight(at.x, at.z) + 0.2;
  const c = game.cam; c.tFocus.set(s.pos.x, 0, s.pos.z); c.focus.copy(c.tFocus); c.tDist = c.dist = 7; c.tPitch = c.pitch = 0.45; c.tYaw = c.yaw = 0.6;
  for (let i = 0; i < 3; i++) game.update(0.05);
  game.combat.explode(at, 2.0, null, [120, 300], +rad);
  window.__goreS = s;
  if (org && !game.gore.gibs.some(g => !g.cutLocal)) game.gore.eviscerate(s, at, 0.45);   /* (ORGANS=1: make sure the organ shots have organs) */
  return { name: s.name, state: s.state, gibs: game.gore.gibs.length, cut: s.gore ? [...s.gore.cut] : null, drops: game.gore.drops.length };
}, [+rad, +dist, !!process.env.ORGANS]);
console.log(JSON.stringify(info));
// close-ups after the smoke has thinned (the smoke system is hidden for the frame): overview, stump on the body, the nearest limb,
// an organ, the organ spread.  Files <out>_<k>_<what>.jpg; T=<s> sim seconds first (default 5)
const T = +(process.env.T || 5), shots = (process.env.SHOTS || 'body,stump,limb,organ,spread').split(',');
for (let t = 0; t < T; t += 0.05) await p.evaluate(() => game.update(0.05));
let k = 0;
for (const what of shots) {
  const img = await p.evaluate((what) => {
    const s = window.__goreS, c = game.cam, G = game.gore.gibs, V = s.pos.constructor, limbs = G.filter(g => g.cutLocal), orgs = G.filter(g => !g.cutLocal);
    let P = s.model.getObjectByName('Spine').getWorldPosition(new V()), d = 2.6, pitch = 0.62;
    let dir = null;
    if (what === 'stump') { const all = (s.goreObjs || []).filter(o => o.name === 'gore_stump'), st = all.find(o => /Leg/.test(o.parent?.name || '')) || all[0]; if (!st) return null;
      P = st.getWorldPosition(new V()); d = 0.42; dir = new V(0, 1, 0).applyQuaternion(st.getWorldQuaternion(game.renderer.camera.quaternion.clone())); dir.y = Math.max(dir.y, 0) + 0.5; dir.normalize(); }
    if (what === 'limb') { if (!limbs[0]) return null; P = limbs[0].obj.position; d = 0.75; pitch = 0.7; }
    if (what === 'organ') { const o = orgs.find(g => g.rope?.anchor) || orgs.find(g => g.rope) || orgs[0]; if (!o) return null; const sp = P.clone(); P = (o.rope ? o.rope.center : o.obj.position).clone(); P.y = Math.max(P.y, sp.y * 0.5 + P.y * 0.5 - 0.05);
      dir = P.clone().sub(sp); dir.y = 0; dir.normalize(); dir.y = 1.1; dir.normalize(); d = 0.75; }
    if (what === 'spread') { if (!orgs.length) return null; P = new V(); orgs.forEach(g => P.add(g.rope ? g.rope.center : g.obj.position)); P.multiplyScalar(1 / orgs.length); d = 2.2; pitch = 0.85; }
    /* the RTS camera keeps 1.2-1.6 m above its focus and a 0.5 m near plane: place the render camera directly for close-ups */
    const cm = game.renderer.camera, yaw = 0.9, n0 = cm.near; cm.near = 0.03; cm.updateProjectionMatrix();
    game.city.clearPlants(P.x, P.z, 1.6); const hid = []; for (const q of game.squads) for (const m of q.soldiers) if (m !== s && m.model?.visible) { m.model.visible = false; hid.push(m.model); }   /* (test only: no grass blades between the lens and a close-up) */
    if (dir) cm.position.copy(P).addScaledVector(dir, d); else cm.position.set(P.x + Math.sin(yaw) * Math.cos(pitch) * d, P.y + Math.sin(pitch) * d, P.z + Math.cos(yaw) * Math.cos(pitch) * d); cm.lookAt(P.x, P.y, P.z); cm.updateMatrixWorld();
    const sm = game.fx.smoke.mesh; sm.visible = false;
    game.renderer.render(0.016, performance.now() / 1000); game.renderer.render(0.016, performance.now() / 1000);
    const u = game.renderer.r.domElement.toDataURL('image/jpeg', 0.92); sm.visible = true; hid.forEach(m => { m.visible = true; }); cm.near = n0; cm.updateProjectionMatrix(); return u; }, what);
  if (img) fs.writeFileSync(`${out}_${k}_${what}.jpg`, Buffer.from(img.split(',')[1], 'base64')); k++;
}
console.log(JSON.stringify(await p.evaluate(() => game.gore.gibs.filter(g => g.rope).map(g => { const P = g.rope.P, ys = [], xs = []; for (let i = 0; i < P.length; i += 3) { ys.push(+(P[i + 1] - game.city.groundHeight(P[i], P[i + 2])).toFixed(3)); xs.push([+P[i].toFixed(2), +P[i + 2].toFixed(2)]); } const pa = g.obj.geometry.attributes.position.array; let nan = 0, mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9]; for (let i = 0; i < pa.length; i++) { if (!isFinite(pa[i])) nan++; else { mn[i % 3] = Math.min(mn[i % 3], pa[i]); mx[i % 3] = Math.max(mx[i % 3], pa[i]); } }
    return { nan, mn: mn.map(v => +v.toFixed(2)), mx: mx.map(v => +v.toFixed(2)), mat: g.obj.material.type, spine: window.__goreS.model.getObjectByName('Spine').getWorldPosition(new window.__goreS.pos.constructor()).toArray().map(v => +v.toFixed(2)), vis: g.obj.visible, inScene: !!g.obj.parent, type: g.rope.type, anchored: !!g.rope.anchor, asleep: g.asleep, t: +g.t.toFixed(2), ys: ys.join(' '), first: xs[0], last: xs[xs.length - 1] }; }))));
console.log(JSON.stringify(await p.evaluate(() => ({ gibs: game.gore.gibs.map(g => [g.asleep, g.obj.position.toArray().map(v => +v.toFixed(2)), +(g.obj.position.y - game.city.groundHeight(g.obj.position.x, g.obj.position.z)).toFixed(3)]), drops: game.gore.drops.length }))));
await b.close(); server.close();
