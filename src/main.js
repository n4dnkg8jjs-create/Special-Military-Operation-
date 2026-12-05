import * as THREE from 'three';
import { PLACED } from './world/instancer.js';
import { Game } from './game/game.js';
import { HUD } from './ui/hud.js';
import { Input } from './ui/input.js';
import { MAPS } from './world/maps.js';
import './world/real.js';   // real-place maps (OSM layouts): registers their world builders + picker previews
import { Campaign } from './campaign/state.js';
import { Campaign2 } from './campaign/v2/state.js';
import { collectResult } from './game/campaignBattle.js';
import { manifest } from './net/battle.js';
import './ui/menu.js';
import { DroneFeed, droneFeedEnabled } from './ui/droneFeed.js';

const Q = new URLSearchParams(location.search);
const $ = id => document.getElementById(id);

async function start(opts) {
  $('menu').classList.add('hidden'); $('loading').classList.remove('hidden');
  if ($('loadMap')) $('loadMap').textContent = `${MAPS[opts.map]?.name || 'Deploying'}${opts.campaign?.sectorName ? ' · ' + opts.campaign.sectorName : ''}`;
  // (canvas-drawn text - street signs, minimap labels, markers - is drawn once into textures: the custom faces must be loaded first)
  try { await Promise.race([Promise.all(['600 10px "Barlow SC"', '700 10px "Barlow SC"', '700 10px "SMO Cond"', '800 10px "SMO Cond"'].map(f => document.fonts.load(f))), new Promise(r => setTimeout(r, 2500))]); } catch { }
  const game = window.game = new Game(opts);
  try {
    await game.init((f, msg) => { window.__loadF = f; $('loadBar').style.width = `${Math.round(f * 100)}%`; $('loadText').textContent = msg; if ($('loadPct')) $('loadPct').textContent = `${Math.round(f * 100)}%`; });
  } catch (e) { console.error(e); $('loadText').textContent = 'Failed to start: ' + e.message; throw e; }
  const hud = new HUD(game); new Input(game, hud);
  if (droneFeedEnabled()) try { new DroneFeed(game); } catch (e) { console.warn('drone view', e); }   // FPV drone view window (ui/droneFeed.js)
  if (opts.campaign && !opts.net) {   // campaign battle: briefing line + the option to break off the attack / give up the sector
    const C = opts.campaign, b = document.createElement('button');
    b.textContent = 'Withdraw'; b.title = 'Pull the task group out: the battle counts as lost, survivors are saved'; b.id = 'withdrawBtn'; b.className = 'btn btn-danger btn-s';
    b.onclick = () => { if (game.over || !confirm('Withdraw the task group from the battle?')) return; game.over = true; game.result = { win: false, title: 'WITHDRAWN', why: `The task group pulled back from ${C.sectorName}.` }; hud.showEnd(game.result); };
    ($('hud-sys') || document.body).appendChild(b);
    setTimeout(() => hud.alert(`${C.mode === 'attack' ? 'Attack' : 'Defend'}: ${C.sectorName} — ${C.mode === 'attack' ? 'take the objectives from the dug-in enemy' : 'hold the objectives against the enemy attack'}`, 'good'), 1500);
  }
  $('loading').classList.add('hidden');
  if (game.assets.missing.length) console.info('Procedural stand-ins used for:', game.assets.missing.join(', '));
  const names = game.objectives.map(o => o.name); hud.alert(`${game.playerFaction.name}: take ${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}, then hold them for ${opts.minutes} minutes`, 'good');
  if (Q.has('sim')) { // headless test mode: simulate N seconds, render one frame, report
    window.__done = false;
    const total = +Q.get('sim'); game.noRender = true; const cam = Q.get('cam');
    if (cam) { if (!/^(fight|atgm|fpv|fpvtgt|burn|contact|enemy)$/.test(cam)) { const [x, z, d, yaw, pitch] = cam.split(',').map(Number); game.cam.lookAt(x, z); game.cam.tDist = d || 80; if (yaw != null && !isNaN(yaw)) game.cam.tYaw = yaw; if (pitch) game.cam.tPitch = pitch; } }
    if (Q.get('sel')) hud.select([game.playerUnits[+Q.get('sel')]]);
    if (!Q.has('deploy')) game.startBattle();
    if (Q.has('fpvfeed')) {   // drone-view test (ui/droneFeed.js): from fpvat=<s> the player's FPV team launches at the nearest enemy in reach (vehicles first); the sim stops at fpvfeed=mid (cruise, fpvt=<s> airborne) | dive (fpvd=<m> from the aim point) | lost (SIGNAL LOST)
      const st = Q.get('fpvfeed') || 'mid', at = +(Q.get('fpvat') || 0), q = game.squads.find(s => s.side === 'player' && s.kind === 'fpv'), S = q?.support; let sent = false;
      if (S) { S.scanT = 1e9; if (st !== 'lost') S.reactions = () => {}; }   // (screenshots of the flight: nobody shoots this one down)
      const step0 = window.__replayStep;
      window.__replayStep = t => { step0?.(t); if (sent || !S || t < at || S.drone) return; const p = S.pilot(); if (!p) return;
        const foes = game.enemiesOf('player').filter(u => !u.destroyed && !(u.type === 'squad' && (u.mounted || u.building))).map(u => [u, (u.type === 'vehicle' ? u.pos : u.center()).distanceTo(p.pos)]).filter(([, d]) => d > 60 && d < 850).sort((a, b) => (b[0].type === 'vehicle') - (a[0].type === 'vehicle') || a[1] - b[1]);
        if (foes.length) { sent = true; const u = foes[0][0]; (u.detect ||= {}).player = 1.6; (u.seenBy ||= {}).player = 0; u.spotted = true; S.launch(u); S.drone.t = 0; window.__fpvT = u; window.__fpvTarget = `${foes[0][0].name || foes[0][0].kind} ${Math.round(foes[0][1])} m`; } };
      window.__simStop = () => { const d = S?.drone, F = game.droneFeed; return st === 'mid' ? d?.phase === 'cruise' && d.age > +(Q.get('fpvt') || 7) : st === 'dive' ? d?.phase === 'dive' && d.pos.distanceTo(d.aim) < +(Q.get('fpvd') || 14) : sent && F?.mode === 'lost' && F.lostT > 0.9; };
    }
    if (Q.has('fpvcontact')) {   // spotting v3 test (game.spotFor tiers, support.js 'search'): from fpvat=<s> the player's FPV team is tasked on the nearest unconfirmed contact ("?") in reach; the sim stops at fpvcontact=search (circling it, fpvt=<s>) | found (diving on what it found) | any (search or found)
      const st = Q.get('fpvcontact') || 'search', at = +(Q.get('fpvat') || 20), q = game.squads.find(s => s.side === 'player' && s.kind === 'fpv'), S = q?.support; let sent = false;
      if (S) { S.scanT = 1e9; S.reactions = () => {}; }
      const step0 = window.__replayStep;
      const L = window.__fpvLog = []; let lastPh = null;
      window.__replayStep = t => { step0?.(t); const dd = S?.drone; if (sent && (dd ? `${dd.phase}${dd.contact ? 'C' : ''}${dd.found ? 'F' : ''}${dd.spec ? 'S' : ''}` : 'none') !== lastPh) { lastPh = dd ? `${dd.phase}${dd.contact ? 'C' : ''}${dd.found ? 'F' : ''}${dd.spec ? 'S' : ''}` : 'none'; L.push(`${t.toFixed(1)} ${lastPh}`); }
        if (sent || !S || t < at || S.drone) return; const p = S.pilot(); if (!p) return;
        const c = game.enemiesOf('player').filter(u => u.tier === 1 && !(u.type === 'squad' && u.mounted)).map(u => [u, Math.hypot(u.qx - p.pos.x, u.qz - p.pos.z)]).filter(([, d]) => d > 60 && d < 850).sort((a, b) => a[1] - b[1])[0];
        if (c) { sent = true; q.focus = c[0]; S.launch(c[0], true); S.drone.t = 0; window.__fpvT = c[0]; window.__fpvTarget = `contact ${Math.round(c[1])} m (really ${c[0].type === 'vehicle' ? c[0].kind : 'infantry'})`; } };
      window.__simStop = () => { const d = S?.drone; return !!d && ((st !== 'found' && d.phase === 'search' && d.searchT > +(Q.get('fpvt') || 3)) || (st !== 'search' && d.found && d.phase === 'dive')); };
    }
    if (Q.has('fire')) { const [fx, fz] = Q.get('fire').split(',').map(Number); game.fx.emitter(new THREE.Vector3(fx, 0, fz), 'fire', 1.3, 999); }
    if (Q.has('fireat')) { const [fx, fz] = Q.get('fireat').split(',').map(Number); for (const u of game.playerUnits) u.fireAt = { p: new THREE.Vector3(fx, 0, fz), until: 1e9 }; }
    if (Q.has('spgat')) { const [fx, fz] = Q.get('spgat').split(',').map(Number); for (const u of game.playerUnits) if (u.kind === 'spg') u.fireAt = { p: new THREE.Vector3(fx, 0, fz) }; }
    if (Q.has('trenchtest')) {   // enemy squad dug into trench i (2 men in the dugout), player assault squad clears it
      const tq = Q.get('trenchtest'), TS = game.city.trenchSystems || [];
      const T = tq.includes(',') ? (() => { const [x, z] = tq.split(',').map(Number); return TS.slice().sort((a, b) => Math.hypot(a.center[0] - x, a.center[1] - z) - Math.hypot(b.center[0] - x, b.center[1] - z))[0]; })() : TS[+tq || 0];
      const es = game.squads.find(s => s.side === 'enemy' && !s.mounted && !s.support && s.kind !== 'atgm' && s.kind !== 'fpv');
      const ps = game.squads.find(s => s.side === 'player' && s.assault);
      if (T && es && ps) {
        for (const b of game.ai?.units || []) if (b.sq === es) b.dead = true; for (const b of game.ai?.army || []) if (b.sq === es) b.dead = true;
        if (!Q.has('occupy')) {
        es.soldiers.forEach((s, i) => { const sl = T.slots[i % T.slots.length]; s.pos.set(sl.x, 0, sl.z); s.path = null; });
        es.orderTrench(T);
        es.soldiers.forEach(s => { if (s.trenchSlot) { s.pos.set(s.trenchSlot.x, 0, s.trenchSlot.z); s.path = null; s.pathReq = null; } });
        if (T.dugouts[0]) es.effective.slice(-2).forEach(s => es.enterDugout(s, T.dugouts[0]));
        }
        if (!Q.has('noclear')) {
          if (ps.mounted) { ps.dismount(); for (const s of ps.soldiers) { if (s.dmWait != null) ps.exitCarrier(s); s.jumpT = 0; s.path = null; s.goal = null; } }
          const L = T.lines[0], d = [L[0][0] - L[1][0], L[0][1] - L[1][1]], n = Math.hypot(d[0], d[1]) || 1;
          ps.soldiers.forEach((s, i) => { const [x, z] = game.nav.nearestFree(L[0][0] + d[0] / n * (14 + (i >> 1) * 2), L[0][1] + d[1] / n * (14 + (i >> 1) * 2) + (i % 2 ? 1.5 : -1.5), 0.4, 6); s.pos.set(x, 0, z); s.path = null; s.goal = null; s.inside = null; });
          if (Q.has('occupy')) { ps.orderTrench(T); ps.soldiers.forEach(s => { if (s.trenchSlot) { s.pos.set(s.trenchSlot.x, 0, s.trenchSlot.z); s.path = null; s.pathReq = null; } }); } else ps.orderClearTrench(T);
        }
        globalThis.__tt = { T, es, ps };
      }
    }
    if (Q.has('shell')) { const [x, z] = Q.get('shell').split(',').map(Number); game.callStrike(x, z, 8, 22, 'enemy', 2, 'arty'); }
    if (Q.has('treeshell')) {   // shelled-trees test (world/treeDamage.js): a barrage on the leafy tree nearest x,z, camera on it, timing in __info.trees
      const TD = game.treeDamage, [qx, qz, rounds = 8, cal = 'arty'] = Q.get('treeshell').split(','); let bt = -1, bd = 1e9;
      for (let t = 0; t < TD.N; t++) { if (!TD.tInfo[t].leafy || TD.tInfo[t].bush) continue; const d = Math.hypot(TD.x[t] - +qx, TD.z[t] - +qz); if (d < bd) { bd = d; bt = t; } }
      const tx = TD.x[bt], tz = TD.z[bt], prof = { blastMs: 0, blasts: 0, updMs: 0, upd: 0, maxUpd: 0 }, ob = game.fx.onBlast, ou = game.fx.onUpdate;
      if (Q.has('notrees')) { game.fx.onBlast = game.fx.onUpdate = null; }
      else { game.fx.onBlast = (p, w) => { const t0 = performance.now(); ob(p, w); prof.blastMs += performance.now() - t0; prof.blasts++; }; game.fx.onUpdate = dt => { const t0 = performance.now(); ou(dt); const d = performance.now() - t0; prof.updMs += d; prof.upd++; prof.maxUpd = Math.max(prof.maxUpd, d); }; }
      if (+rounds > 0) game.callStrike(tx, tz, +rounds, +(Q.get('spread') || 14), 'enemy', 1.5, cal);
      if (!cam) { game.cam.lookAt(tx, tz); game.cam.tDist = +(Q.get('dist') || 45); game.cam.tYaw = +(Q.get('yaw') || 0.4); game.cam.tPitch = +(Q.get('pitch') || 0.32); }
      window.__treeTest = () => ({ at: [Math.round(tx), Math.round(tz)], ...TD.stats, leaves: TD.L.alive, wood: TD.W.alive, prof: { blastMsAvg: +(prof.blastMs / Math.max(1, prof.blasts)).toFixed(2), updMsAvg: +(prof.updMs / Math.max(1, prof.upd)).toFixed(3), updMsMax: +prof.maxUpd.toFixed(2) } });
    }
    if (Q.has('hitlog')) globalThis.__hitlog = 1;
    if (Q.has('doors')) for (const v of game.vehicles) v.doorT = 1e9;
    if (Q.has('burn')) { const v = game.playerUnits.filter(u => u.type === 'vehicle')[+Q.get('burn')]; v.burning = 0.01; }
    if (Q.has('bail')) { const v = game.playerUnits.filter(u => u.type === 'vehicle')[+Q.get('bail')]; if (v.passengers) v.passengers.dismount(); v.burning = 0.01; v.bailAt = 0.2; v.firefight = false; if (Q.has('bailturret')) v.turretYaw = +Q.get('bailturret'); }   // (firefight: no fire-fighting attempt, bail at once)
    if (Q.has('collapse')) { const b = game.city.buildings[+Q.get('collapse')]; game.city.collapseSection(b, +(Q.get('sec') || 0), game); }
    const t0 = performance.now();
    for (let t = 0; t < total; t += 0.05) { window.__replayStep?.(t); game.frame(0.05); if (game.over || window.__simStop?.()) break; }
    if (cam === 'fight') { // frame the nearest firefight
      let best = null, bd = 1e9;
      for (const e of game.squads) if (e.side === 'enemy' && !e.mounted && !e.destroyed) for (const p of game.squads) if (p.side === 'player' && !p.mounted && !p.destroyed) { const d = e.center().distanceTo(p.center()); if (d < bd) { bd = d; best = [e.center(), p.center()]; } }
      if (best) { const m = best[0].clone().lerp(best[1], 0.35); game.cam.lookAt(m.x, m.z); game.cam.tDist = +(Q.get('dist') || 38); game.cam.tYaw = Math.atan2(best[1].x - best[0].x, best[1].z - best[0].z) + 0.5; game.cam.tPitch = 0.45; }
    }
    if (cam === 'enemy') { const e = game.unitsOf('enemy'), c = e.reduce((a, u) => { const p = u.type === 'vehicle' ? u.pos : u.center(); a.x += p.x / e.length; a.z += p.z / e.length; return a; }, { x: 0, z: 0 }); game.cam.lookAt(c.x, c.z); game.cam.tDist = +(Q.get('dist') || 160); game.cam.tPitch = +(Q.get('pitch') || 0.8); window.__fog = { enemyMenDrawn: game.squads.filter(q => q.side === 'enemy').reduce((n, q) => n + q.soldiers.filter(s => s.visible).length, 0), enemyVehDrawn: game.vehicles.filter(v => v.side === 'enemy' && v.root.visible).length, enemyUnits: e.length, phase: game.phase }; }   // (spotting v3: where the enemy really is - nothing of it should be drawn while it is unknown)
    if (cam === 'contact') {   // spotting v3 test: the player's FPV drone if it is up, else the nearest unconfirmed contact ("?") to an identified enemy / the front
      const d = game.squads.find(s => s.side === 'player' && s.kind === 'fpv')?.support?.drone, foes = game.enemiesOf('player').filter(u => !(u.type === 'squad' && u.mounted));
      const c = d ? d.pos : (() => { const q = foes.filter(u => u.tier === 1), idf = foes.filter(u => u.tier === 2); let b = null, bd = 1e9; for (const u of q) { const ref = idf.length ? idf : game.unitsOf('player'); for (const r of ref) { const p = r.type === 'vehicle' ? r.pos : r.center(), dd = Math.hypot(p.x - u.qx, p.z - u.qz); if (dd < bd) { bd = dd; b = [u.qx * 0.75 + p.x * 0.25, u.qz * 0.75 + p.z * 0.25]; } } } return b ? { x: b[0], z: b[1] } : null; })();
      if (c) { game.cam.lookAt(c.x, c.z); game.cam.tDist = +(Q.get('dist') || 90); game.cam.tPitch = +(Q.get('pitch') || 0.75); if (Q.get('yaw')) game.cam.tYaw = +Q.get('yaw'); }
      window.__fog = { log: window.__fpvLog?.slice(-12), player: foes.reduce((a, u) => (a[u.tier || 0]++, a), [0, 0, 0]), drone: d ? { phase: d.phase, found: !!d.found, spec: !!d.spec, searchT: +(d.searchT || 0).toFixed(1), target: d.target?.tier } : null, target: window.__fpvTarget };
    }
    if (cam === 'fpvtgt' && window.__fpvT) { const p = window.__fpvT.type === 'vehicle' ? window.__fpvT.pos : window.__fpvT.center(); game.cam.lookAt(p.x, p.z); game.cam.tDist = +(Q.get('dist') || 70); game.cam.tPitch = 0.6; }   // (drone-view test: the main view on its target)
    if (cam === 'burn' && Q.has('burn')) { const v = game.playerUnits.filter(u => u.type === 'vehicle')[+Q.get('burn')]; if (v) { game.cam.lookAt(v.pos.x, v.pos.z); game.cam.tDist = +(Q.get('dist') || 16); game.cam.tYaw = +(Q.get('yaw') || 2.4); game.cam.tPitch = 0.42; } }   // (burn look test)
    if (cam === 'atgm' || cam === 'fpv') { const q = game.squads.find(s => s.side === 'player' && s.kind === cam); if (q) { const c = (q.effective[0] || q.soldiers[0]).pos; game.cam.lookAt(c.x, c.z); game.cam.tDist = +(Q.get('dist') || 9); game.cam.tYaw = +(Q.get('yaw') || 2.8); game.cam.tPitch = 0.35; } }
    for (let i = 0; i < 40; i++) game.cam.update(0.05);
    if (Q.has('nofx')) { game.fx.smoke.mesh.visible = false; game.fx.glow.mesh.visible = false; }
    if (Q.has('nofog')) game.scene.fog.density = 0;
    game.noRender = false; game.frame(0.0001); game.renderer.render(0.016, game.time);
    const gl = game.renderer.r.getContext(); gl.finish();
    const rt0 = performance.now(); game.renderer.r.info.autoReset = false; game.renderer.r.info.reset(); for (let i = 0; i < 3; i++) { game.frame(0.016); } gl.finish(); const renderMs = (performance.now() - rt0) / 3;
    const ri = game.renderer.r.info;
    const br = {}; game.scene.traverse(o => { if (!(o.isMesh) || !o.visible) return; let vis = true; for (let p = o; p; p = p.parent) if (!p.visible) { vis = false; break; } if (!vis) return; const g = o.geometry; const t = (g.index ? g.index.count : g.attributes.position?.count || 0) / 3 * (o.isInstancedMesh ? o.count : 1); let k = o.isSkinnedMesh ? 'soldier' : o.isInstancedMesh ? 'inst:' + (o.name || '?').replace(/_(intact|damaged|holed|destroyed)$/, '') : 'mesh'; let r = o; while (r.parent && r.parent !== game.scene) r = r.parent; if (!o.isSkinnedMesh && !o.isInstancedMesh) k = 'mesh:' + (r.name || r.type); (br[k] ||= [0, 0]); br[k][0]++; br[k][1] += Math.round(t); });
    window.__br = Object.entries(br).sort((a, b) => b[1][1] - a[1][1]).slice(0, 25);
    window.__info = { renderMs: Math.round(renderMs), calls: Math.round(ri.render.calls / 3), tris: Math.round(ri.render.triangles / 3), programs: ri.programs?.length, simMs: Math.round(performance.now() - t0), time: Math.round(game.time), over: game.over, result: game.result?.title,
      objectives: game.objectives.map(o => `${o.id}:${o.owner}:${Math.round(o.control)}`),
      player: game.stats.player, enemy: game.stats.enemy, squads: game.squads.map(s => `${s.side[0]}${s.effective.length}/${Math.round(s.morale)}${s.routing ? 'R' : ''}${s.mounted ? 'M' : ''}`).join(' '),
      vehicles: game.vehicles.map(v => `${v.side[0]}${v.kind}${v.destroyed ? 'X' : Math.round(v.hp)}`).join(' '), missing: game.assets.missing.length, support: game.squads.filter(s => s.support).map(s => `${s.side[0]}:${s.name}:${s.effective.length}:${s.status()}`).join(' | '), slog: (game.supportLog || []).slice(-30), sdbg: game.squads.filter(s => s.kind === 'atgm' && s.side === 'player').map(q => { const sp = q.support; return { st: sp.state, crew: q.effective.map(m => [m.role.role, m.curName, +(m.cur?.time || 0).toFixed(2), m.kitObjs?.filter(o => o.userData.atgmFolded).map(o => o.visible)]), nodes: Object.entries(sp.nodes || {}).filter(([k]) => /tripod|tube|folded|control|cable/.test(k)).map(([k, n]) => k + ':' + (n.o.visible ? 1 : 0) + ':' + (n.o.parent?.name || n.o.parent?.type)) }; }), tt: globalThis.__tt ? (() => { const { T, es, ps } = globalThis.__tt, O = ps.order; return { T: [T.center.map(Math.round), T.slots.length, T.dugouts.length, T.lines.length], es: es.effective.length + '/' + es.soldiers.length + ' dug:' + es.soldiers.filter(s => s.dugout).length, ps: ps.effective.length + '/' + ps.soldiers.length, order: O?.type, phase: O?.phase, p: O?.p?.toFixed(1), tot: O?.route?.total?.toFixed(1), gren: ps.soldiers.map(s => s.grenades ?? 0).join(''), lead: O?.file?.[0] ? [O.file[0].pos.x, O.file[0].pos.z].map(Math.round) : null, entry: O?.route?.pts[0].map(Math.round), esc: [es.center().x, es.center().z].map(Math.round), pm: ps.soldiers.map(s => [s.pos.x.toFixed(1), s.pos.y.toFixed(2), s.pos.z.toFixed(1), s.stance, s.trenchSlot ? s.trenchSlot.kind : '-', game.city.trenchInfo(s.pos.x, s.pos.z)?.kind || 'no'].join(' ')), dug: T.dugouts.map(d => d.door.map(Math.round)) }; })() : null, trenchUse: ['player', 'enemy'].map(sd => game.squads.filter(q => q.side === sd).reduce((a, q) => a + q.soldiers.filter(m => m.trenchSlot && m.effective).length, 0) + '/' + game.squads.filter(q => q.side === sd && q.order?.type === 'clear').length + 'clr').join(' '), placed: Q.has('placed') ? Object.entries(PLACED.reduce((a, p) => { const k = p.template.name || p.template.type; a[k] = (a[k] || 0) + p.matrices.length; return a; }, {})).map(([k, v]) => k + ':' + v).join(' ') : undefined, camp: game.campaign ? collectResult(game) : undefined, ff: game.vehicles.filter(v => v.firefight != null).map(v => v.name + ':' + (v.firefight ? 'on ' + v.firefight.t.toFixed(1) : v.firefight)), netSent: window.__sent, netSnap: window.__snap, crushed: (game.city.crushables || []).filter(c => c.crushed).length + '/' + (game.city.crushables || []).length, particles: game.fx.smoke.p.length, glow: game.fx.glow.p.length, bigNear: game.fx.smoke.p.filter(o => o.size1 > 6 && Math.hypot(o.x - game.renderer.camera.position.x, o.z - game.renderer.camera.position.z) < 120).length };
    if (window.__treeTest) window.__info.trees = window.__treeTest();
    if (game.droneFeed && Q.has('fpvfeed')) {   // drone view: state + frame cost with / without the window (paused, feed re-rendered every frame = worst case)
      const F = game.droneFeed; window.__info.feed = { ...F.stats(), target: window.__fpvTarget };
      if (Q.has('fpvbench')) { const N = +(Q.get('fpvbench') || 8), run = () => { gl.finish(); const a = performance.now(); for (let i = 0; i < N; i++) game.frame(1 / 30); gl.finish(); return +((performance.now() - a) / N).toFixed(1); };
        if (Q.has('fpvbr')) { F.dbg = cam => { F.dbg = null; const fr = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)), br = {}, sp = new THREE.Sphere();
          game.scene.traverseVisible(o => { if (!o.isMesh) return; const g = o.geometry; if (!o.isInstancedMesh && o.frustumCulled !== false) { g.boundingSphere || g.computeBoundingSphere(); sp.copy(g.boundingSphere).applyMatrix4(o.matrixWorld); if (!fr.intersectsSphere(sp)) return; } if (o.isInstancedMesh && o.frustumCulled !== false) { o.boundingSphere || o.computeBoundingSphere?.(); if (o.boundingSphere) { sp.copy(o.boundingSphere).applyMatrix4(o.matrixWorld); if (!fr.intersectsSphere(sp)) return; } }
            const t = (g.index ? g.index.count : g.attributes.position?.count || 0) / 3 * (o.isInstancedMesh ? o.count : 1), k = o.isSkinnedMesh ? 'soldier' : (o.isInstancedMesh ? 'inst:' : 'mesh:') + (o.name || o.parent?.name || '?').replace(/_(intact|damaged|holed|destroyed)$/, '').slice(0, 30); (br[k] ||= [0, 0]); br[k][0]++; br[k][1] += Math.round(t); });
          window.__info.feedBr = Object.entries(br).sort((a, b) => b[1][1] - a[1][1]).slice(0, 18); }; F.acc = 1; game.frame(1 / 30); }
        game.paused = true; const st0 = { ...F.st }; const on = run(), feedCpu = +((F.st.ms - st0.ms) / Math.max(1, F.st.n - st0.n)).toFixed(2); F.visible = false; const off = run(); F.visible = true; const on2 = run();
        window.__info.feedBench = { frameMsWith: on, frameMsWithout: off, frameMsWith2: on2, feedCpuMs: feedCpu, scale: game.renderer.dyn?.scale ?? 1 }; F.visible = true; }
    }
    if (window.__fog) window.__info.fog = window.__fog;
    window.__done = true; return;
  }
  let last = performance.now();
  const loop = now => {
    const dt = Math.max(0, Math.min(0.1, (now - last) / 1000)); last = Math.max(last, now);
    try { game.frame(dt); } catch (e) { console.error(e); }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  window.__done = true;
}

$('startBtn').addEventListener('click', () => {
  const side = document.querySelector('input[name=side]:checked').value;
  const rl = $('roundLen').value; const minutes = rl === 'rand' ? 10 + Math.floor(Math.random() * 7) : +rl;
  try { localStorage.setItem('smo_quality', $('quality').value); } catch { }
  start({ side, minutes, quality: $('quality').value, map: selMap });
});
// ---------------------------------------------------------------- campaign
const launchCampaignBattle = () => { location.href = `${location.pathname}?cbattle=1`; };
const openCampaign = () => import('./campaign/v2/ui.js').then(m => m.openCampaign2(launchCampaignBattle));   // v2 grid campaign (versus: net/versus_ui.js on the same v2 grid)
$('campaignBtn')?.addEventListener('click', () => { try { localStorage.setItem('smo_quality', $('quality').value); } catch { } openCampaign(); });
if (Q.has('campaign')) openCampaign();
if (Q.has('ctest')) {   // headless test of a campaign battle without a stored campaign
  const side = Q.get('side') || 'UA', mode = Q.get('ctest') || 'attack';
  const force = [{ uid: 1, key: 'mech_btr', name: '1st Platoon', kind: 'mech', men: 6, menMax: 8, veh: { kind: 'btr', hp: 0.7 }, xp: 3 }, { uid: 2, key: 'mech_ifv', name: '2nd Platoon', kind: 'imech', men: 8, menMax: 8, veh: { kind: 'ifv', hp: 1 }, xp: 6 },
    { uid: 3, key: 'tank', name: 'Tank 1', kind: 'tank', men: 0, veh: { kind: 'tank', hp: 1 }, xp: 0 }, { uid: 4, key: 'assault', name: 'Assault group', kind: 'assault', men: 5, menMax: 6, xp: 9 }, { uid: 5, key: 'fpv', name: 'Drone team', kind: 'fpv', men: 2, menMax: 2, xp: 2 }, ...(Q.has('atgmtruck') ? [{ uid: 6, key: 'atgm_truck', name: 'AT platoon (pickup)', kind: 'atgm', men: 3, menMax: 3, veh: { kind: 'atgmtruck', hp: 1 }, xp: 2 }] : [])];
  const fakePeer = { on() { return this; }, send(t, d) { window.__sent = (window.__sent || 0) + JSON.stringify(d).length; }, sendSnap(t, d) { window.__snap = JSON.stringify(d).length; } };
  start({ side, minutes: 12, quality: Q.get('quality') || 'low', map: Q.get('map') || 'farmland', net: Q.has('fakenet') ? { role: 'host', peer: fakePeer, enemyForce: force.map(u => ({ ...u, uid: u.uid + 100 })), enemyMods: {} } : undefined, campaign: { sector: 's1', sectorName: 'Test sector', map: Q.get('map') || 'farmland', mode, fort: 2, strength: 2, force, enemy: [{ kind: 'mech' }, { kind: 'foot' }, { kind: 'tank' }, { kind: 'atgm' }], mods: { armorPlate: 0.1, fpvDrones: 2, accuracy: 0.1, reconDrone: true }, side } });
}
if (Q.has('cbattle')) {
  const setup = Campaign2.pendingBattle() || Campaign.pendingBattle();
  if (setup) start({ side: setup.side, minutes: 12, quality: Q.get('quality') || localStorage.getItem('smo_quality') || 'medium', map: MAPS[setup.map] ? setup.map : (setup.mapFallback || setup.map), campaign: setup }).then(() => {
    // the battle as it stands, kept while it runs: a battle left without its end screen (reload, back button, closed tab)
    // is withdrawn on the sector map with the losses it really had so far (Campaign2.withdrawBattle), not a fresh force
    const g = window.game; if (!g?.campaign?.v2 || Q.has('sim')) return;
    const keep = () => { if (g.phase !== 'deploy' && !g.over) Campaign2.storeLive(collectResult(g)); };
    setInterval(keep, 5000); window.addEventListener('pagehide', keep);
  });
  else openCampaign();
}
// ---------------------------------------------------------------- versus (2 players): lobby, and battles in an iframe
$('versusBtn')?.addEventListener('click', () => { try { localStorage.setItem('smo_quality', $('quality').value); } catch { } import('./net/versus_ui.js').then(m => m.openVersus()); });
if (Q.has('versus') || Q.has('join')) import('./net/versus_ui.js').then(m => m.openVersus());
if (Q.has('vsbattle') && window.parent?.__vs) {
  const P = window.parent.__vs, o = P.opts, quality = localStorage.getItem('smo_quality') || 'medium';
  const go = net => start({ ...o, minutes: 12, quality, net }).then(() => {
    const g = window.game;
    if (o.net.role === 'host') {
      P.peer.send('manifest', manifest(g));
      let sent = false; window.__campaignReturn = () => { if (sent) return; sent = true; P.done(collectResult(g, 'player'), collectResult(g, 'enemy')); };
      const iv = setInterval(() => { if (g.over) { clearInterval(iv); setTimeout(() => window.__campaignReturn(), 25000); } }, 1000);   // don't keep the opponent waiting forever
    } else window.__campaignReturn = () => { const b = document.querySelector('#endscreen button.big'); if (b) b.textContent = 'WAITING FOR THE HOST…'; };
  });
  if (o.net.role === 'client') {
    // the host builds the battle first: show a loading screen with the host's progress, never the main menu
    $('menu').classList.add('hidden'); $('loading').classList.remove('hidden');
    if ($('loadMap')) $('loadMap').textContent = `${MAPS[o.map]?.name || 'Battle'}${o.campaign?.sectorName ? ' · ' + o.campaign.sectorName : ''}`;
    const wait = f => { if (window.game) return; $('loadBar').style.width = `${Math.round(f * 50)}%`; $('loadText').textContent = `Waiting for the host to load the battle… ${Math.round(f * 100)}%`; if ($('loadPct')) $('loadPct').textContent = ''; };
    wait(0); P.peer.on('vsload', wait);
    P.peer.on('vsfail', msg => { if (!window.game) $('loadText').textContent = `The host's battle failed to load (${msg}). Waiting for the host…`; });
    let got = false; P.peer.on('manifest', man => { if (got) return; got = true; go({ ...o.net, peer: P.peer, manifest: man }); });
    setTimeout(() => { if (!got) $('loadText').textContent = 'Still waiting for the host — their computer may be slow to load, or the connection dropped. Keep this open.'; }, 120000);
  } else {
    const iv = setInterval(() => P.peer.send('vsload', window.__loadF || 0), 700);   // the joiner sees how far the host's load is
    go({ ...o.net, peer: P.peer }).then(() => clearInterval(iv), e => { clearInterval(iv); P.peer.send('vsfail', e.message); P.fail?.(e.message); });
  }
}
// test hook: replay a recorded versus stream (tools/mp_record.mjs) into a joiner game — index.html?vsreplay&sim=N
if (Q.has('vsreplay')) fetch('previews/versus/stream.json').then(r => r.json()).then(S => {
  const H = {}, peer = { on(t, f) { (H[t] ||= []).push(f); return this; }, send() {}, sendSnap() {} };
  const msgs = S.rec.filter(m => m.t !== 'manifest');
  window.__replayStep = t => { while (msgs.length && (msgs[0].t !== 'snap' || msgs[0].d.t <= t)) { const m = msgs.shift(); for (const f of H[m.t] || []) f(m.d); } };
  start({ side: S.side, minutes: 12, quality: Q.get('quality') || 'low', map: S.map, campaign: { sectorName: 'replay', mode: 'attack', force: [], enemy: [] }, net: { role: 'client', peer, manifest: S.manifest } });
});
// end of a campaign battle: report back to the brigade and return to the sector map
window.__campaignReturn = () => { const g = window.game; if (g?.campaign) (g.campaign.v2 ? Campaign2 : Campaign).storeResult(collectResult(g)); location.href = `${location.pathname}?campaign=1`; };

// ---------------------------------------------------------------- map picker (size badge on each card + in the header)
let selMap = localStorage.getItem('smo_map') || 'city'; if (!MAPS[selMap]) selMap = 'city';
function drawMapPreview(c, m) {
  const x = c.getContext('2d'), S = c.width, k = S / m.sizeM, o = m.sizeM / 2, P = (v) => (v + o) * k;
  x.fillStyle = m.kind === 'rural' ? '#4a4a33' : '#3b3c36'; x.fillRect(0, 0, S, S);
  if (m.drawPreview) m.drawPreview(x, S);
  else if (m.kind === 'rural') { const r = mulberry32(5); for (let i = 0; i < 26; i++) { x.fillStyle = ['#5a5238', '#3d3326', '#6b6340', '#4d5232'][Math.floor(r() * 4)]; x.fillRect(r() * S, r() * S, 20 + r() * 50, 20 + r() * 50); } }
  for (const r of m.roads) { x.fillStyle = r.type === 'track' ? '#7a6c55' : '#8a8a84'; x.fillRect(P(r.x0), P(r.z0), Math.max(1.2, (r.x1 - r.x0) * k), Math.max(1.2, (r.z1 - r.z0) * k)); }
  x.strokeStyle = '#2f4a25'; x.lineWidth = 3; for (const [a, b, c2, d] of m.treelines || []) { x.beginPath(); x.moveTo(P(a), P(b)); x.lineTo(P(c2), P(d)); x.stroke(); }
  x.fillStyle = '#c9c4b5'; for (const [bx, bz, rot, mod, , dm] of m.buildings) { const L = mod * 3.2, D = dm * 3.2; x.save(); x.translate(P(bx), P(bz)); x.rotate(-rot); x.fillRect(-L / 2 * k, -D / 2 * k, Math.max(1.5, L * k), Math.max(1.5, D * k)); x.restore(); }
  for (const v of m.villages || []) { x.fillStyle = '#b8a98e'; const n = 14; for (let i = 0; i < n; i++) { const t = v.from + (v.to - v.from) * i / n; for (const sd of [-1, 1]) { const cx = v.street === 'x' ? t : (v.x0 + v.x1) / 2 + sd * 14, cz = v.street === 'x' ? (v.z0 + v.z1) / 2 + sd * 14 : t; x.fillRect(P(cx) - 1, P(cz) - 1, 2.2, 2.2); } } }
  for (const ob of m.objectives) { x.fillStyle = '#dfe4d6'; x.beginPath(); x.arc(P(ob.x), P(ob.z), 4, 0, 7); x.fill(); x.fillStyle = '#111'; x.font = '700 7px "SMO Cond", sans-serif'; x.textAlign = 'center'; x.fillText(ob.id, P(ob.x), P(ob.z) + 2.5); }
  x.fillStyle = 'rgba(92,178,230,.35)'; const z1 = m.deployZones.player; x.fillRect(P(z1.x0), P(z1.z0), (z1.x1 - z1.x0) * k, (z1.z1 - z1.z0) * k);
  x.fillStyle = 'rgba(234,90,75,.35)'; const z2 = m.deployZones.enemy; x.fillRect(P(z2.x0), P(z2.z0), (z2.x1 - z2.x0) * k, (z2.z1 - z2.z0) * k);
}
function mulberry32(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function pickMap(id) {
  selMap = id; try { localStorage.setItem('smo_map', id); } catch { }
  const m = MAPS[id];
  for (const el of document.querySelectorAll('.mapcard')) el.classList.toggle('sel', el.dataset.map === id);
  $('mapKicker').innerHTML = `${m.name}<span class="size-big">${m.size.toUpperCase()} · ${m.sizeM} × ${m.sizeM} m</span>`;
  const obs = m.objectives.map(o => `<b>${o.id} — ${o.name}</b>`), list = obs.length > 1 ? `${obs.slice(0, -1).join(', ')} and ${obs[obs.length - 1]}` : obs[0];
  $('mapBrief').innerHTML = m.blurb;   // the map's own summary (objectives are listed beside it)
}
if ($('mapPick')) {
  for (const m of Object.values(MAPS)) {
    const el = document.createElement('div'); el.className = 'mapcard'; el.dataset.map = m.id;
    el.innerHTML = `<span class="size">${m.size.toUpperCase()}</span><canvas width="184" height="184"></canvas><div><div class="mc-name">${m.name}</div><div class="mc-sub">${m.sizeM} × ${m.sizeM} m · ${m.sub || (m.kind === 'rural' ? 'Farmland, villages' : 'Urban, panel blocks')}</div><div class="mc-obj">${m.objectives.map(o => `<span><i>${o.id}</i>${o.name}</span>`).join('')}</div>${m.credit ? `<div class="mc-credit">${m.credit}</div>` : ''}</div>`;
    drawMapPreview(el.querySelector('canvas'), m); el.addEventListener('click', () => pickMap(m.id)); el.tabIndex = 0; el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickMap(m.id); } }); $('mapPick').appendChild(el);
  }
  pickMap(selMap);
}
if (!['autostart', 'cbattle', 'ctest', 'vsbattle', 'vsreplay', 'campaign', 'versus'].some(k => Q.has(k))) requestAnimationFrame(() => { window.__done = true; });   // headless screenshots of the menu
if (Q.has('autostart')) start({ side: Q.get('side') || 'UA', minutes: +(Q.get('min') || 12), quality: Q.get('quality') || 'medium', map: Q.get('map') || 'city' });
