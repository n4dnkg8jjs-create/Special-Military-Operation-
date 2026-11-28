/* node tools/dev/bughunt.mjs <map> [simSeconds=240] - one headless battle stepped at 20 Hz: page errors, console errors / warnings
   (deduplicated), and state checks every 10 s: NaN / far-off positions, soldiers under the ground or high in the air, vehicles off
   the map / sunk, men stuck mounting / on a path for a long time, squads with orders that never finish */
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const root = new URL('../..', import.meta.url).pathname;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css' };
const server = http.createServer((req, res) => { const p = path.join(root, decodeURIComponent(req.url.split('?')[0])); if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(res); });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const [map = 'city', simS = '240'] = process.argv.slice(2);
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--js-flags=--max-old-space-size=4096'] });
const p = await b.newPage({ viewport: { width: 800, height: 450 } });
await p.addInitScript(() => { localStorage.setItem('smo_noaudio', '1'); localStorage.setItem('smo_norender', '1'); });
const msgs = new Map(); const add = (k, m) => { const key = k + ': ' + m.split('\n')[0].slice(0, 220); msgs.set(key, (msgs.get(key) || 0) + 1); };
p.on('pageerror', e => add('PAGEERROR', (e.stack || e.message).split('\n').slice(0, 3).join(' | ')));
p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') add(m.type(), m.text()); });
await p.goto(`http://127.0.0.1:${server.address().port}/index.html?autostart&quality=low&map=${map}`);
await p.waitForFunction(() => window.game?.phase === 'deploy', null, { timeout: 560000 });
const issues = await p.evaluate(async (simS) => {
  game.startBattle(); const out = new Map(); const note = (k, d) => { const e = out.get(k) || { n: 0, ex: d }; e.n++; out.set(k, e); };
  const half = (game.nav?.n || 1000) / 2 + 20, gh = (x, z) => game.city.groundHeight ? game.city.groundHeight(x, z) : 0;
  const track = new Map();
  for (let t = 0; t < simS * 20; t++) {
    try { game.update(0.05); } catch (e) { note('UPDATE THROW ' + e.message, e.stack?.split('\n')[1]); }
    if (t % 200) continue;
    for (const sq of game.squads) for (const s of sq.soldiers) {
      if (s.state === 'evac') continue;
      const P = s.pos; if (!isFinite(P.x) || !isFinite(P.y) || !isFinite(P.z)) { note('soldier NaN pos', sq.name); continue; }
      if (Math.abs(P.x) > half || Math.abs(P.z) > half) note('soldier off map', `${sq.name} ${P.x.toFixed(0)},${P.z.toFixed(0)}`);
      if (!s.inside && !s.aboard && s.state !== 'dead' && !s.jumpT && !s.hatchT && !s.mounting && !s.cellar && !s.cellarMove && !s.inBuilding && !s.cqb) {
        const g = gh(P.x, P.z); if (P.y < g - 0.6) { const T = game.city.terrain; note('soldier under ground', `${sq.name} at ${P.x.toFixed(1)},${P.z.toFixed(1)} y ${P.y.toFixed(2)} g ${g.toFixed(2)} terrain ${T?.heightAt?.(P.x, P.z)?.toFixed(2)} clip ${s.curName} stance ${s.stance} trench ${!!s.trenchSys} slot ${!!s.slotRef} bld ${!!game.city.buildingAt?.(P.x, P.z, 0.5)} house ${!!game.houses?.at?.(P.x, P.z, 0.3)} path ${!!(s.path && s.pathI < s.path.length)} order ${sq.order?.type} state ${s.state} med ${!!sq.medevac} kind ${sq.kind} sup ${sq.support?.constructor?.name} cmd ${sq.commanderOf ?? ''} vis ${s.root?.visible} sqActive ${!sq.destroyed} reserve ${!!(sq.reserve || sq.offMap || sq.hidden)} y0 ${s.pos.y.toFixed(2)}`); } if (P.y > g + 1.6 && !s.dmVeh && !s.jumpFix) note('soldier floating', `${sq.name} y ${P.y.toFixed(2)} g ${g.toFixed(2)} clip ${s.curName}`);
      }
      const k = s; const tr = track.get(k) || { mt: 0, x: P.x, z: P.z, still: 0 }; if (s.mounting) tr.mt += 10; else tr.mt = 0; if (tr.mt > 40) note('stuck mounting > 40 s', `${sq.name} ${s.jumpClip}`);
      const moved = Math.hypot(P.x - tr.x, P.z - tr.z); const wants = s.path && s.pathI < s.path.length && s.state !== 'dead' && !s.inside;
      tr.still = wants && moved < 0.5 ? tr.still + 10 : 0; if (tr.still >= 60) note('stuck on a path (60 s no movement)', `${sq.name} at ${P.x.toFixed(0)},${P.z.toFixed(0)} stance ${s.stance} clip ${s.curName}`);
      tr.x = P.x; tr.z = P.z; track.set(k, tr);
    }
    for (const v of game.vehicles) {
      const P = v.pos; if (!isFinite(P.x) || !isFinite(P.y)) { note('vehicle NaN pos', v.name); continue; }
      if (Math.abs(P.x) > half || Math.abs(P.z) > half) note('vehicle off map', v.name);
      const g = gh(P.x, P.z); if (P.y < g - 1.2 && !v.destroyed) note('vehicle sunk', `${v.name} y ${P.y.toFixed(2)} g ${g.toFixed(2)}`);
      const tr = track.get(v) || { x: P.x, z: P.z, still: 0 }; const wants = !v.destroyed && v.path && v.pathI < v.path.length;
      tr.still = wants && Math.hypot(P.x - tr.x, P.z - tr.z) < 0.5 ? tr.still + 10 : 0; if (tr.still >= 60) { const wp = v.path[v.pathI], k = game.nav.idx(wp[0], wp[1]); note('vehicle stuck on a path (60 s)', `${v.name} at ${P.x.toFixed(1)},${P.z.toFixed(1)} wp ${v.pathI}/${v.path.length} ${wp.map(q => q.toFixed(1))} d ${Math.hypot(wp[0] - P.x, wp[1] - P.z).toFixed(1)} spd ${v.speed.toFixed(2)} hdg ${v.heading.toFixed(2)} wpCost ${game.nav.cost[k]} wpVeh ${game.nav.veh?.[k]} stuckT ${v.stuckT ?? '-'} rev ${v.reverseT ?? '-'} order ${v.order?.type} tgt ${!!v.target} imm ${v.immobile} ${JSON.stringify(v.immob || {})} spg ${!!v.spgHold}`); }
      tr.x = P.x; tr.z = P.z; track.set(v, tr);
    }
  }
  const kia = s => game.squads.filter(q => q.side === s).reduce((a, q) => a + q.soldiers.filter(x => x.state === 'dead').length, 0);
  return { t: game.time | 0, phase: game.phase, kia: [kia('player'), kia('enemy')], vehLost: game.vehicles.filter(v => v.destroyed).length, issues: [...out].map(([k, v]) => `${v.n}x ${k} (e.g. ${v.ex})`) };
}, +simS);
console.log(map, JSON.stringify({ t: issues.t, phase: issues.phase, kia: issues.kia, vehLost: issues.vehLost }));
for (const i of issues.issues) console.log('  ISSUE', i);
for (const [k, n] of msgs) console.log('  ' + n + 'x ' + k);
await b.close(); server.close();
