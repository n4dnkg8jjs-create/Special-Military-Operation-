/* node tools/dev/mounttime.mjs [map] - order each player squad onto the nearest carrier, step the sim, print per-man timeline */
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const root = new URL('../..', import.meta.url).pathname;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css' };
const server = http.createServer((req, res) => { const p = path.join(root, decodeURIComponent(req.url.split('?')[0])); if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(res); });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const map = process.argv[2] || 'city';
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 800, height: 450 } });
await p.addInitScript(() => { localStorage.setItem('smo_noaudio', '1'); localStorage.setItem('smo_norender', '1'); });
p.on('pageerror', e => console.log('ERR', e.message));
await p.goto(`http://127.0.0.1:${server.address().port}/index.html?autostart&quality=low&map=${map}`);
await p.waitForFunction(() => window.game?.phase === 'deploy', null, { timeout: 560000 });
console.log(await p.evaluate(async () => { const m = await import('/src/game/soldier.js'); return JSON.stringify(['mount_deck_btr','mount_deck_tank','mount_deck_rear_btr','mount_deck_t72b3','mount_deck_bmp3','mount_deck_bradley','mount_deck_rear_tank','mount_deck_rear_bmp3','mount_deck_rear_t72b3'].map(n => { const w = m.mountWarp(n); return w && [n, +w.dur.toFixed(2), +w.c0.toFixed(2), +w.c1.toFixed(2)]; })); }));
//(q => q.side === 'player').map(q => [q.type || q.kind || q.def?.name, q.soldiers.length, q.mounted, !!q.carrier, q.soldiers.filter(x => x.aboard).length]))));
const out = await p.evaluate(() => {
  game.startBattle();
  const carried = game.squads.filter(q => q.side === 'player' && q.mounted && q.carrier && q.soldiers.length >= 5).map(q => [q, q.carrier]);
  for (const [q] of carried) q.dismount();
  for (let i = 0; i < 300; i++) game.update(0.05);
  for (const [q] of carried) for (const s of q.soldiers) if (s.state !== 'dead') { s.goal = null; s.path = null; }
  for (let i = 0; i < 100; i++) game.update(0.05);
  const vs0 = game.vehicles.filter(v => v.side === 'player' && !v.passengers && ['btr', 'ifv', 'tank'].includes(v.kind)); const T0 = game.time;
  const jobs = [];
  for (const [sq, v] of carried) { sq.orderMount(v); jobs.push({ sq, v, men: {} }); }
  for (let i = 0; i < 1600; i++) {
    game.update(0.05);
    for (const J of jobs) for (const s of J.sq.soldiers) {
      const m = J.men[s.idx] ||= {};
      if (s.mounting && m.start == null) { m.start = +(game.time - T0).toFixed(1); m.clip = s.mountE?.clip || s.jumpClip; m.rate = s.jumpTs && +s.jumpTs.toFixed(2); }
      if (s.aboard && m.end == null) m.end = +(game.time - T0).toFixed(1);
    }
    if (jobs.every(J => J.sq.mounted)) break;
  }
  return jobs.map(J => ({ stuck: J.sq.soldiers.filter(s => !s.aboard && s.state !== 'dead').map(s => ({ i: s.idx, mounting: s.mounting, jumpT: s.jumpT, cur: s.curName, curT: s.cur && +s.cur.time.toFixed(2), state: s.state, eff: s.effective, y: +s.pos.y.toFixed(2), order: J.sq.order?.type, inside: s.inside })), veh: J.v.def.asset || J.v.kind, n: J.sq.soldiers.length, dist: +J.v.pos.distanceTo(J.sq.center()).toFixed(0), mounted: J.sq.mounted, men: J.men }));
});
for (const j of out) { console.log(j.veh, 'men', j.n, 'mounted', j.mounted, JSON.stringify(j.stuck)); for (const [k, m] of Object.entries(j.men)) console.log('  ', k, m.clip || '-', 'rate', m.rate, 'start', m.start, 'aboard', m.end); }
await b.close(); server.close();
