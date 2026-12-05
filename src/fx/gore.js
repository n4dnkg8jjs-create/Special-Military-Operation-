import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Gore v1: blast dismemberment, arterial bleeding, spilled organs.  Only what a burst that close would really do:
//   * when: Hopkinson-Cranz scaled distance Z = R / W^(1/3) (R = distance of the man from the burst, W = TNT-equivalent charge in kg,
//     here ~0.0022 r^3 from the burst's core radius r: hand grenade ~0.06 kg, RPG / FPV warhead ~0.3-1 kg, 122 / 152 mm shell
//     ~3-7 kg).  Traumatic amputation from blast + the fragments it drives is seen within Z ~ 1-1.5 m/kg^1/3 (peak overpressure some
//     hundreds of kPa up to MPa: the limb nearest the burst - legs for a ground burst - goes, usually through the long bone near a
//     joint); bodies closer than Z ~0.55 are torn apart (several limbs, the abdomen opened).  Further out: wounds only (fragHits).
//     A prone man shows less of himself to the blast wave; walls / a building already stop the blast before this runs.
//   * the severed part is cut from the soldier's own posed mesh (triangles skinned mostly to the bones below the cut, skinned on the
//     CPU once, so the piece keeps his uniform, boot, glove, tape), thrown with the blast's push and a tumble, and settles flat on the
//     ground (rigid-body steps: gravity, bounce, friction, lie-down torque; asleep when still - then it costs nothing).  The limb on
//     the body is collapsed into the joint (bone scale ~0: no new skinned meshes or materials) and capped with a torn stump
//     (flesh, bone end, shreds of cloth) on the parent bone.
//   * blood: arterial spurts from the stump in heartbeats that weaken over ~8 s, drops from flying pieces, splats where drops land,
//     a pool that spreads under the stump and runs downhill in a runnel when the ground slopes (decals of fx/blood.js).
//   * organs (body torn open): intestine loops, liver / lung pieces with procedural wet textures (vessels, mesentery fat, glossy).
// Cost: nothing until it happens (a few ms per event: one CPU skin of ~2-4k vertices); at most MAX_GIBS pieces (oldest removed),
// MAX_DROPS droplets in one instanced mesh.  `?gore=0` turns it off.

const MAX_GIBS = 36, MAX_DROPS = 600;
const CUT = {   // limb: [bone at the cut (it and everything below it goes), stump radius, wound region for soldierDamage]
  shinL: ['LeftLeg', 0.06, 'shin', 'L'], shinR: ['RightLeg', 0.06, 'shin', 'R'], legL: ['LeftUpLeg', 0.082, 'thigh', 'L'], legR: ['RightUpLeg', 0.082, 'thigh', 'R'],
  foreL: ['LeftForeArm', 0.047, 'fore', 'L'], foreR: ['RightForeArm', 0.047, 'fore', 'R'], armL: ['LeftArm', 0.056, 'upperarm', 'L'], armR: ['RightArm', 0.056, 'upperarm', 'R'],
  head: ['Neck1', 0.058, 'head', null],
};
const DISTAL = ['shinL', 'shinR', 'foreL', 'foreR'];
const _m2 = new THREE.Matrix4(), _v = new THREE.Vector3(), _w = new THREE.Vector3(), _u = new THREE.Vector3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4(), _s = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
let SEED = 1; const rnd = () => (SEED = (SEED * 16807) % 2147483647) / 2147483647;

// ---------------------------------------------------------------- textures (procedural, made once)
function canvas(n) { const c = document.createElement('canvas'); c.width = c.height = n; return [c, c.getContext('2d')]; }
function tex(c, rep = 1) { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep, rep); t.anisotropy = 4; return t; }
function bumpOf(c) { const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; }
function fleshCanvas() {
  // torn muscle: dark red with fibre striations, fascia, yellow fat, clots
  const [c, x] = canvas(256); x.fillStyle = '#4c0708'; x.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 520; i++) {
    const y0 = rnd() * 256, x0 = rnd() * 256, L = 20 + rnd() * 70, bend = (rnd() - 0.5) * 10, l = 0.35 + rnd() * 0.35;
    x.strokeStyle = `rgba(${120 + rnd() * 60 | 0},${10 + rnd() * 22 | 0},${14 + rnd() * 16 | 0},${l})`; x.lineWidth = 0.8 + rnd() * 2.4;
    x.beginPath(); x.moveTo(x0, y0); x.quadraticCurveTo(x0 + L / 2, y0 + bend, x0 + L, y0 + bend * 0.4); x.stroke();
  }
  for (let i = 0; i < 26; i++) { const g = x.createRadialGradient(0, 0, 0, 0, 0, 1); g.addColorStop(0, 'rgba(232,206,150,0.9)'); g.addColorStop(0.7, 'rgba(205,168,104,0.75)'); g.addColorStop(1, 'rgba(160,110,70,0)');
    x.save(); x.translate(rnd() * 256, rnd() * 256); x.scale(3 + rnd() * 9, 2 + rnd() * 6); x.fillStyle = g; x.beginPath(); x.arc(0, 0, 1, 0, 7); x.fill(); x.restore(); }
  for (let i = 0; i < 9; i++) { x.strokeStyle = 'rgba(225,200,190,0.22)'; x.lineWidth = 2 + rnd() * 4; x.beginPath(); const y = rnd() * 256; x.moveTo(0, y); x.bezierCurveTo(80, y + (rnd() - 0.5) * 40, 170, y + (rnd() - 0.5) * 40, 256, y + (rnd() - 0.5) * 20); x.stroke(); }
  for (let i = 0; i < 40; i++) { x.fillStyle = `rgba(${22 + rnd() * 20 | 0},2,4,${0.45 + rnd() * 0.4})`; x.beginPath(); x.ellipse(rnd() * 256, rnd() * 256, 2 + rnd() * 9, 2 + rnd() * 6, rnd() * 3, 0, 7); x.fill(); }
  return c;
}
function gutCanvas() {
  // intestine wall: pink-grey serosa, mottled, a net of small vessels, mesentery fat
  const [c, x] = canvas(256); x.fillStyle = '#b4827a'; x.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 160; i++) { x.fillStyle = `rgba(${130 + rnd() * 60 | 0},${70 + rnd() * 40 | 0},${70 + rnd() * 35 | 0},0.25)`; x.beginPath(); x.arc(rnd() * 256, rnd() * 256, 4 + rnd() * 18, 0, 7); x.fill(); }
  for (let k = 0; k < 14; k++) {   // vessels: random walks that branch, thinning
    const walk = (px, py, a, w, n) => { x.strokeStyle = `rgba(${110 + rnd() * 40 | 0},12,24,${0.55 + rnd() * 0.3})`; x.lineWidth = w; x.beginPath(); x.moveTo(px, py);
      for (let i = 0; i < n; i++) { a += (rnd() - 0.5) * 0.7; px += Math.cos(a) * 4; py += Math.sin(a) * 4; x.lineTo(px, py); if (w > 0.6 && rnd() < 0.08) { x.stroke(); walk(px, py, a + (rnd() < 0.5 ? 1 : -1) * (0.6 + rnd() * 0.6), w * 0.6, n - i); x.beginPath(); x.moveTo(px, py); } }
      x.stroke(); };
    walk(rnd() * 256, rnd() * 256, rnd() * 6.3, 1.6 + rnd() * 1.4, 30 + rnd() * 30 | 0);
  }
  for (let i = 0; i < 10; i++) { x.fillStyle = 'rgba(226,196,130,0.55)'; x.beginPath(); x.ellipse(rnd() * 256, rnd() * 256, 6 + rnd() * 16, 3 + rnd() * 8, rnd() * 3, 0, 7); x.fill(); }
  return c;
}
function organCanvas(base, spot, n) {
  const [c, x] = canvas(128); x.fillStyle = base; x.fillRect(0, 0, 128, 128);
  for (let i = 0; i < n; i++) { x.fillStyle = spot.replace('A', (0.15 + rnd() * 0.35).toFixed(2)); x.beginPath(); x.arc(rnd() * 128, rnd() * 128, 1 + rnd() * 6, 0, 7); x.fill(); }
  return c;
}
function boneCanvas() {
  const [c, x] = canvas(64); x.fillStyle = '#d9cdb2'; x.fillRect(0, 0, 64, 64);
  for (let i = 0; i < 90; i++) { x.fillStyle = `rgba(${150 + rnd() * 50 | 0},${120 + rnd() * 40 | 0},${90 + rnd() * 30 | 0},0.35)`; x.fillRect(rnd() * 64, rnd() * 64, 1 + rnd() * 2, 1 + rnd() * 2); }
  const g = x.createLinearGradient(0, 0, 0, 64); g.addColorStop(0, 'rgba(110,8,8,0.85)'); g.addColorStop(0.35, 'rgba(110,8,8,0.2)'); g.addColorStop(1, 'rgba(110,8,8,0)'); x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  return c;
}

let KIT = null;
function kit() {
  if (KIT) return KIT;
  SEED = 4242;
  const fc = fleshCanvas(), gc = gutCanvas();
  const wet = (map, bump, rough, color = 0xffffff) => new THREE.MeshStandardMaterial({ map, bumpMap: bump, bumpScale: 1.2, roughness: rough, metalness: 0, color, side: THREE.DoubleSide });
  const flesh = wet(tex(fc), bumpOf(fc), 0.3), gut = wet(tex(gc), bumpOf(gc), 0.24);
  const liver = wet(tex(organCanvas('#3c0b10', 'rgba(15,0,4,A)', 220)), null, 0.22), lung = wet(tex(organCanvas('#a86068', 'rgba(70,10,20,A)', 420)), null, 0.42);
  const bone = new THREE.MeshStandardMaterial({ map: tex(boneCanvas()), roughness: 0.55 });
  const drop = new THREE.MeshStandardMaterial({ color: 0x3a0005, roughness: 0.18, metalness: 0.05 });
  // stump: flesh dome bulging out of the cut (+Y out), jagged, shreds of skin / cloth round the rim; bone end through the middle
  const dome = new THREE.SphereGeometry(1, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2); { const p = dome.attributes.position;
    for (let i = 0; i < p.count; i++) { const y = p.getY(i), k = 1 + (y > 0.05 ? (rnd() - 0.4) * 0.35 : 0); p.setXYZ(i, p.getX(i) * (y > 0.05 ? k : 1.04), y * 0.42 * k, p.getZ(i) * (y > 0.05 ? k : 1.04)); } dome.computeVertexNormals(); }
  const shreds = []; for (let i = 0; i < 7; i++) { const a = i / 7 * Math.PI * 2 + rnd() * 0.5, h = 0.25 + rnd() * 0.45, g = new THREE.ConeGeometry(0.16 + rnd() * 0.12, h, 4, 1, true);
    g.translate(0, h / 2, 0); g.rotateX(-0.5 - rnd() * 0.5); g.rotateY(-a + Math.PI / 2); g.translate(Math.cos(a) * 0.95, 0.02, Math.sin(a) * 0.95); shreds.push(g); }
  const stumpGeo = mergeGeometries([dome.toNonIndexed(), ...shreds.map(g => g.toNonIndexed())]);
  const boneGeo = new THREE.CylinderGeometry(0.2, 0.25, 0.75, 9, 2, true); { const p = boneGeo.attributes.position; for (let i = 0; i < p.count; i++) if (p.getY(i) > 0.3) p.setY(i, p.getY(i) + (rnd() - 0.5) * 0.3); boneGeo.translate(0, 0.25, 0); boneGeo.computeVertexNormals(); }
  // organs
  const guts = [0, 1, 2].map(k => { const pts = []; let p = new THREE.Vector3(), a = rnd() * 6.3, b = 0;
    for (let i = 0; i < 12; i++) { a += 0.9 + rnd() * 0.9; b += (rnd() - 0.5) * 0.8; pts.push(p.clone()); p = p.clone().add(new THREE.Vector3(Math.cos(a) * 0.07, Math.sin(b) * 0.03, Math.sin(a) * 0.07)); }
    const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 72, 0.017 + k * 0.003, 8, false); g.center(); return g; });
  const lump = (sx, sy, sz, n) => { const g = new THREE.IcosahedronGeometry(1, 2), p = g.attributes.position;
    const f = [rnd() * 9, rnd() * 9, rnd() * 9];
    for (let i = 0; i < p.count; i++) { _v.fromBufferAttribute(p, i); const k = 1 + n * (Math.sin(_v.x * 3 + f[0]) * Math.sin(_v.y * 4 + f[1]) * Math.sin(_v.z * 3 + f[2]) + (rnd() - 0.5) * 0.4); p.setXYZ(i, _v.x * sx * k, _v.y * sy * k, _v.z * sz * k); }
    g.computeVertexNormals(); return g; };
  const liverGeo = lump(0.09, 0.035, 0.065, 0.25), lungGeo = lump(0.07, 0.05, 0.06, 0.3), chunks = [0, 1, 2, 3].map(() => lump(0.025 + rnd() * 0.02, 0.018 + rnd() * 0.015, 0.022 + rnd() * 0.02, 0.45));
  const dropGeo = new THREE.SphereGeometry(1, 6, 4);
  return KIT = { flesh, gut, liver, lung, bone, drop, stumpGeo, boneGeo, guts, liverGeo, lungGeo, chunks, dropGeo };
}

function stump(r) {
  const K = kit(), g = new THREE.Group(); g.name = 'gore_stump';
  const f = new THREE.Mesh(K.stumpGeo, K.flesh), b = new THREE.Mesh(K.boneGeo, K.bone);
  f.scale.setScalar(r); b.scale.set(r, r * 0.9, r); f.castShadow = b.castShadow = true; g.add(f, b); return g;
}

// ---------------------------------------------------------------- cutting a limb out of the posed soldier mesh
const unpatched = new WeakMap();
function plainMat(m) {
  let o = unpatched.get(m); if (o) return o;
  o = new THREE.MeshStandardMaterial({ map: m.map || null, normalMap: m.normalMap || null, roughnessMap: m.roughnessMap || null, color: m.color?.clone() || 0xffffff,
    roughness: m.roughness ?? 0.9, metalness: m.metalness ?? 0, vertexColors: true, side: THREE.DoubleSide });
  unpatched.set(m, o); return o;
}
function boneSet(cut) { const S = new Set(); cut.traverse(o => { if (o.isBone) S.add(o.name); }); return S; }
// triangles of a skinned mesh whose vertices hang (> half their weight) on the bones in `names`
function limbTris(mesh, names) {
  const G = mesh.geometry, key = [...names].join(','), cache = G.userData.goreTris ||= {};
  if (cache[key]) return cache[key];
  const si = G.attributes.skinIndex, sw = G.attributes.skinWeight, bones = mesh.skeleton.bones, n = si.count, own = new Uint8Array(n);
  const inSet = bones.map(b => names.has(b.name));
  for (let i = 0; i < n; i++) { let w = 0; for (let k = 0; k < 4; k++) { const b = si.getComponent(i, k); if (inSet[b]) w += sw.getComponent(i, k); } own[i] = w > 0.5 ? 1 : 0; }
  const I = G.index, out = [];
  if (I) for (let t = 0; t < I.count; t += 3) { const a = I.getX(t), b = I.getX(t + 1), c = I.getX(t + 2); if (own[a] && own[b] && own[c]) out.push(a, b, c); }
  return cache[key] = out;
}
function cutPiece(meshes, names, cutW, matrixOf) {
  // CPU skin of the selected triangles' vertices in the current pose -> world -> one rigid BufferGeometry per source material
  const parts = [];
  for (const mesh of meshes) {
    const tris = limbTris(mesh, names); if (tris.length < 12) continue;
    const G = mesh.geometry, P = G.attributes.position, N = G.attributes.normal, UV = G.attributes.uv, C = G.attributes.color;
    const map = new Map(), pos = [], nrm = [], uv = [], col = [], idx = [];
    for (const a of tris) {
      let j = map.get(a);
      if (j === undefined) {
        j = map.size; map.set(a, j);
        mesh.getVertexPosition(a, _v); _v.applyMatrix4(mesh.matrixWorld);
        if (N) { _u.fromBufferAttribute(P, a).addScaledVector(_w.fromBufferAttribute(N, a), 0.02); mesh.applyBoneTransform(a, _u); _u.applyMatrix4(mesh.matrixWorld).sub(_v).normalize(); } else _u.set(0, 1, 0);
        pos.push(_v.x, _v.y, _v.z); nrm.push(_u.x, _u.y, _u.z);
        if (UV) uv.push(UV.getX(a), UV.getY(a));
        let r = 1, g = 1, b = 1; if (C) { r = C.getX(a); g = C.getY(a); b = C.getZ(a); }
        const d = _v.distanceTo(cutW), k = Math.max(0, 1 - d / 0.075);          // blood-soaked where it was torn off
        col.push(r * (1 - k) + 0.42 * k * r, g * (1 - k) + 0.03 * k * g, b * (1 - k) + 0.035 * k * b);
      }
      idx.push(j);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    if (uv.length) g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
    const m = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    parts.push(new THREE.Mesh(g, plainMat(m)));
  }
  return parts;
}

// ---------------------------------------------------------------- the system
export class Gore {
  constructor(game) {
    this.g = game; this.gibs = []; this.emit = []; this.flows = []; this.on = !/[?&]gore=0\b/.test(globalThis.location?.search || '');
    this.drops = []; this.dm = null;
  }
  ground(x, z) { return this.g.city?.groundHeight ? this.g.city.groundHeight(x, z) : 0; }
  dropMesh() {
    if (this.dm) return this.dm; const K = kit();
    const m = this.dm = new THREE.InstancedMesh(K.dropGeo, K.drop, MAX_DROPS); m.count = 0; m.frustumCulled = false; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.name = 'gore_drops';
    this.g.scene.add(m); return m;
  }
  // called from combat.explode for every man inside the blast core: d = his distance from the burst, radius = the burst's core radius
  blast(s, at, d, radius, owner) {
    if (!this.on || this.g.noRender || !s.model || s.fallback || s.inside || s.inBuilding || s.cellar || s.aboard || s.inCab) return;
    if (this.g.camDist(s.pos) > 170) return;                                   // (no one would see it: not worth the cut)
    const W = 0.0022 * radius * radius * radius, Z = d / Math.cbrt(W) * (s.stance === 'prone' ? 1.25 : 1);
    if (Z > 1.6) return;
    if (Z < 1.0 && s.alive && s.state !== 'dead') this.g.combat.hitSoldier(s, { dmg: [400, 600], type: 'blast' }, at, true, owner);   // (this close nobody lives)
    if (s.state !== 'dead' || (s.gore && s.gore.n >= 4)) return;
    const R = Math.random, cand = Object.keys(CUT).filter(k => k !== 'head' && !(s.gore?.cut?.has(k)));
    // nearer limbs go first (legs for a ground burst): weight 1 / distance^2 of the limb from the burst
    s.model.updateMatrixWorld(true);
    const wpos = k => { const b = s.model.getObjectByName(CUT[k][0]); return b ? b.getWorldPosition(new THREE.Vector3()) : s.pos.clone(); };
    const pick = (list) => { let tot = 0; const w = list.map(k => { const p = wpos(k), dd = Math.max(0.3, p.distanceTo(at)); const x = 1 / (dd * dd); tot += x; return x; }); let r = R() * tot; for (let i = 0; i < list.length; i++) { r -= w[i]; if (r <= 0) return list[i]; } return list[list.length - 1]; };
    let n = Z < 0.55 ? 2 + (R() < 0.5 ? 1 : 0) : Z < 1.0 ? 1 + (R() < 0.35 ? 1 : 0) : R() < 0.4 ? 1 : 0;
    let list = Z < 1.0 ? cand : cand.filter(k => DISTAL.includes(k));
    const chosen = [];
    while (n-- > 0 && list.length) {
      const k = pick(list); chosen.push(k);
      // a whole leg / arm takes its shin / forearm with it; a shin / forearm rules out its whole limb
      const side = k.slice(-1), base = k.replace(/[LR]$/, '');
      list = list.filter(x => x !== k && !(x.slice(-1) === side && ((base === 'leg' && x === 'shin' + side) || (base === 'shin' && x === 'leg' + side) || (base === 'arm' && x === 'fore' + side) || (base === 'fore' && x === 'arm' + side))));
    }
    if (Z < 0.55 && R() < 0.3) chosen.push('head');
    for (const k of chosen) this.sever(s, k, at, Z);
    if (Z < 0.55 && R() < 0.65 || Z < 1.0 && R() < 0.1) this.eviscerate(s, at, Z);
  }
  sever(s, limb, at, Z) {
    const [bn, r, region, side] = CUT[limb], cut = s.model.getObjectByName(bn), par = cut?.parent; if (!cut || !par?.isBone) return;
    const G = s.gore ||= { cut: new Set(), n: 0 }; if (G.cut.has(limb)) return; G.cut.add(limb); G.n++;
    s.model.updateMatrixWorld(true);
    const names = boneSet(cut), cutW = cut.getWorldPosition(new THREE.Vector3()), parW = par.getWorldPosition(new THREE.Vector3());
    // the held weapon goes down with the hand that held it
    if (s.weaponObj && !s.dropped) { let o = s.weaponObj.parent; while (o && o !== cut && o !== s.model) o = o.parent; if (o === cut) s.dropWeapon?.(); }
    const meshes = []; s.model.traverseVisible(o => { if (o.isSkinnedMesh && o.skeleton) meshes.push(o); });
    const parts = cutPiece(meshes, names, cutW);
    // collapse the limb on the body into its joint; torn stump on the parent bone
    cut.scale.setScalar(0.001);
    const st = stump(r), dir = _v.copy(cut.position).normalize();
    st.position.copy(cut.position); st.quaternion.setFromUnitVectors(_up, dir); par.add(st); (s.goreObjs ||= []).push(st);
    s.dmg?.addWound?.(region, null, { dead: true, side, big: true });
    // the piece: centred, a stump cap at its torn end facing back toward the body
    if (parts.length) {
      const box = new THREE.Box3(); for (const p of parts) { p.geometry.computeBoundingBox(); box.union(p.geometry.boundingBox); }
      const c = box.getCenter(new THREE.Vector3()), grp = new THREE.Group(); grp.name = 'gore_limb_' + limb;
      for (const p of parts) { p.geometry.translate(-c.x, -c.y, -c.z); p.castShadow = true; grp.add(p); }
      const cap = stump(r * 0.92); cap.position.copy(cutW).sub(c); cap.quaternion.setFromUnitVectors(_up, _w.copy(parW).sub(cutW).normalize()); grp.add(cap);
      grp.position.copy(c);
      const out = _u.copy(c).sub(at); out.y = Math.max(out.y, 0.2); out.normalize();
      const sp = Math.min(13, 8 / Math.max(Z, 0.4)) * (0.6 + 0.5 * Math.random());
      const v = out.multiplyScalar(sp); v.y = Math.min(v.y, 3.5) + 1.5 + Math.random() * 2.5;   /* (thrown out and along, not 20 m up) */
      this.addGib(grp, v, 6 + Math.random() * 10, { cutLocal: cap.position.clone(), owned: parts.map(p => p.geometry), bleed: 3 });
    }
    // arterial bleeding from the stump; blood thrown with the piece
    this.emit.push({ obj: st, t: 0, dur: 6 + Math.random() * 4, ph: Math.random(), hz: 1.6 + Math.random() * 0.5, k: limb === 'head' || /leg|arm/.test(limb) ? 1.25 : 0.85, s, pooled: false });
    for (let i = 0; i < 14; i++) this.drop(cutW, _v.set((Math.random() - 0.5) * 4, 1 + Math.random() * 3, (Math.random() - 0.5) * 4).addScaledVector(_w.copy(cutW).sub(at).normalize(), 3));
  }
  eviscerate(s, at, Z) {
    const K = kit(), sp = s.model.getObjectByName('Spine'); if (!sp) return;
    const c = sp.getWorldPosition(new THREE.Vector3()), out = _u.copy(c).sub(at); out.y = Math.max(0.3, out.y); out.normalize();
    const list = [[K.guts[0], K.gut], [K.guts[1], K.gut], [Math.random() < 0.5 ? K.guts[2] : K.liverGeo, Math.random() < 0.5 ? K.gut : K.liver], [K.lungGeo, K.lung],
      ...K.chunks.map(g => [g, K.flesh]), ...K.chunks.slice(0, 2 + (Math.random() * 3 | 0)).map(g => [g, K.flesh])];
    for (const [geo, mat] of list) {
      const m = new THREE.Mesh(geo, mat); m.castShadow = true; m.position.copy(c).add(_v.set((Math.random() - 0.5) * 0.2, (Math.random() - 0.3) * 0.2, (Math.random() - 0.5) * 0.2));
      m.quaternion.setFromEuler(new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6));
      const v = out.clone().multiplyScalar((2 + Math.random() * 5) * Math.min(2, 1 / Math.max(Z, 0.5))); v.x += (Math.random() - 0.5) * 3; v.z += (Math.random() - 0.5) * 3; v.y = Math.min(v.y, 3) + 1.2 + Math.random() * 2.5;
      this.addGib(m, v, 4 + Math.random() * 12, { bleed: geo === K.liverGeo || mat === K.flesh ? 1 : 0.5 });
    }
    for (let i = 0; i < 2; i++) s.dmg?.addWound?.('torso', null, { dead: true, big: true });
    for (let i = 0; i < 24; i++) this.drop(c, _v.copy(out).multiplyScalar(2 + Math.random() * 4).add(_w.set((Math.random() - 0.5) * 3, 1 + Math.random() * 2.5, (Math.random() - 0.5) * 3)));
    this.emit.push({ obj: sp, t: 0, dur: 5, ph: 0, hz: 1.2, k: 0.6, s, pooled: false, ooze: true });
  }
  addGib(obj, v, spin, o = {}) {
    // half extents and long axis in the piece's own frame (its meshes' boxes in its local space)
    obj.updateMatrixWorld(true); const l = new THREE.Box3();
    if (obj.isMesh) { obj.geometry.computeBoundingBox(); l.copy(obj.geometry.boundingBox); }
    else obj.traverse(m => { if (m.isMesh) { m.geometry.computeBoundingBox(); _m.copy(m.matrixWorld).premultiply(_m2.copy(obj.matrixWorld).invert()); l.union(m.geometry.boundingBox.clone().applyMatrix4(_m)); } });
    const half = l.getSize(new THREE.Vector3()).multiplyScalar(0.5);
    const long = half.x >= half.y && half.x >= half.z ? new THREE.Vector3(1, 0, 0) : half.y >= half.z ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1);
    const gib = { obj, v: v.clone(), w: new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar(spin), half, long, t: 0, still: 0, asleep: false, ground: false, bleed: o.bleed || 0, cutLocal: o.cutLocal || null, owned: o.owned || [], tr: 0 };
    this.g.scene.add(obj); this.gibs.push(gib);
    while (this.gibs.length > MAX_GIBS) this.removeGib(this.gibs[0]);
    return gib;
  }
  removeGib(b) {
    const i = this.gibs.indexOf(b); if (i >= 0) this.gibs.splice(i, 1);
    b.obj.parent?.remove(b.obj); for (const g of b.owned) g.dispose();
  }
  drop(p, v) {
    if (this.drops.length >= MAX_DROPS) return;
    this.drops.push({ p: p.clone(), v: v.clone(), r: 0.005 + Math.random() * 0.008 });
  }
  update(dt) {
    if (!this.on || (!this.gibs.length && !this.drops.length && !this.emit.length && !this.flows.length) || dt <= 0) return;
    const R = Math.random, B = this.g.blood;
    // ---- pieces
    const nSub = Math.min(4, Math.ceil(dt * 30 - 1e-6));                      // (fixed ~1/30 s substeps: same flight at any frame rate)
    for (let k = 0; k < nSub; k++) for (const b of this.gibs) {
      if (b.asleep) continue;
      const h = dt / nSub; b.t += h; const o = b.obj;
      b.v.y -= 9.81 * h; o.position.addScaledVector(b.v, h);
      const wl = b.w.length(); if (wl > 1e-4) { _q.setFromAxisAngle(_u.copy(b.w).divideScalar(wl), wl * h); o.quaternion.premultiply(_q).normalize(); }
      // support height: the piece's half extents projected on the vertical
      _m.makeRotationFromQuaternion(o.quaternion); const e = _m.elements;
      const sup = Math.abs(e[1]) * b.half.x + Math.abs(e[5]) * b.half.y + Math.abs(e[9]) * b.half.z;
      const gy = this.ground(o.position.x, o.position.z);
      if (o.position.y - sup < gy) {
        o.position.y = gy + sup;
        if (b.v.y < -1.2 && b.bleed && B) { const r = 0.04 + R() * 0.05; B.add(o.position.x, gy + 0.012, o.position.z, R() * 6.3, r, r * 1.4); }
        if (b.v.y < 0) b.v.y = -b.v.y * 0.22;
        const f = Math.max(0, 1 - h * 9); b.v.x *= f; b.v.z *= f; b.w.multiplyScalar(Math.max(0, 1 - h * 7));
        // lie down: turn the long axis toward the horizontal
        _v.copy(b.long).applyQuaternion(o.quaternion); _w.set(_v.x, 0, _v.z);
        if (_w.lengthSq() > 1e-6) { _w.normalize(); _q.setFromUnitVectors(_v, _w); o.quaternion.premultiply(_q.slerp(new THREE.Quaternion(), 1 - Math.min(1, h * 5))).normalize(); }
        b.ground = true;
      }
      // blood thrown off a flying piece
      if (b.bleed && !b.ground && (b.tr += dt) > 0.05) { b.tr = 0; if (b.cutLocal) _v.copy(b.cutLocal).applyMatrix4(o.matrixWorld); else _v.copy(o.position); this.drop(_v, _w.copy(b.v).multiplyScalar(0.7).add(_u.set((R() - 0.5), R(), (R() - 0.5)))); }
      if (b.ground && b.v.length() < 0.15 && b.w.length() < 0.6) b.still += dt; else b.still = 0;
      if (b.still > 0.35 || b.t > 7) this.settle(b);
    }
    // ---- arterial spurts / ooze from stumps (heartbeats, weakening)
    for (let i = this.emit.length - 1; i >= 0; i--) {
      const E = this.emit[i]; E.t += dt; if (E.t > E.dur) { this.emit.splice(i, 1); continue; }
      const o = E.obj; if (!o.parent) { this.emit.splice(i, 1); continue; }
      const fade = 1 - E.t / E.dur, beat = (E.t * E.hz + E.ph) % 1, prev = ((E.t - dt) * E.hz + E.ph) % 1;
      o.getWorldPosition(_s); _q.setFromRotationMatrix(_m.extractRotation(o.matrixWorld)); const dir = _u.set(0, 1, 0).applyQuaternion(_q);
      if (!E.ooze && beat < prev) {                                            // a heartbeat: a jet of drops along the stump
        const n = 6 + (10 * fade | 0);
        for (let j = 0; j < n; j++) this.drop(_s, _v.copy(dir).multiplyScalar((0.8 + 2.2 * R()) * fade * E.k).add(_w.set((R() - 0.5) * 0.5, (R() - 0.2) * 0.4, (R() - 0.5) * 0.5)));
      }
      if (R() < dt * 14) this.drop(_s, _v.set((R() - 0.5) * 0.3, -0.1, (R() - 0.5) * 0.3).addScaledVector(dir, 0.3));
      // pool under it once the body lies still; a runnel downhill when the ground slopes
      if (!E.pooled && E.t > 1.6 && B && (E.s.ragdoll == null || E.t > 3.2)) {
        E.pooled = true; const gy = this.ground(_s.x, _s.z), big = 0.28 + R() * 0.22;
        B.add(_s.x, gy + 0.012, _s.z, R() * 6.3, 0.05, 0.05, big, big * (0.8 + R() * 0.5), big / (14 + R() * 8));
        this.flows.push({ x: _s.x, z: _s.z, vol: 10 + R() * 10, acc: 0 });
      }
    }
    // ---- blood running downhill from a pool
    for (let i = this.flows.length - 1; i >= 0; i--) {
      const F = this.flows[i]; F.acc += dt; if (F.acc < 0.7) continue; F.acc = 0;
      const e = 0.15, gx = (this.ground(F.x + e, F.z) - this.ground(F.x - e, F.z)) / (2 * e), gz = (this.ground(F.x, F.z + e) - this.ground(F.x, F.z - e)) / (2 * e), sl = Math.hypot(gx, gz);
      if (sl < 0.05 || F.vol <= 0) { this.flows.splice(i, 1); continue; }
      const ux = -gx / sl, uz = -gz / sl, st = 0.09 + 0.05 * R(); F.x += ux * st + (R() - 0.5) * 0.03; F.z += uz * st + (R() - 0.5) * 0.03; F.vol--;
      const wd = 0.025 + 0.02 * Math.min(1, F.vol / 10);
      B?.add(F.x - ux * st * 0.5, this.ground(F.x, F.z) + 0.012, F.z - uz * st * 0.5, Math.atan2(ux, uz), wd * 0.4, st * 0.4, wd, st * 0.75, wd * 0.8);
      if (F.vol <= 0) { const r = 0.06 + R() * 0.06; B?.add(F.x, this.ground(F.x, F.z) + 0.012, F.z, R() * 6.3, 0.02, 0.02, r, r * 1.3, r / 6); }
    }
    // ---- droplets
    if (this.drops.length) {
      const m = this.dropMesh(); let n = 0;
      for (let i = this.drops.length - 1; i >= 0; i--) {
        const d = this.drops[i]; d.v.y -= 9.81 * dt; d.p.addScaledVector(d.v, dt);
        const gy = this.ground(d.p.x, d.p.z);
        if (d.p.y <= gy) {
          if (B && R() < 0.4) { const r = d.r * (2.5 + R() * 3), sp = Math.hypot(d.v.x, d.v.z); B.add(d.p.x, gy + 0.012, d.p.z, Math.atan2(d.v.x, d.v.z), r, r * (1 + Math.min(2.5, sp * 0.5))); }
          this.drops[i] = this.drops[this.drops.length - 1]; this.drops.pop(); continue;
        }
      }
      for (const d of this.drops) {
        const sp = d.v.length(); _q.setFromUnitVectors(_up, _v.copy(d.v).divideScalar(sp || 1));
        m.setMatrixAt(n++, _m.compose(d.p, _q, _s.set(d.r, d.r * (1 + Math.min(3, sp * 0.35)), d.r)));
      }
      m.count = n; m.instanceMatrix.needsUpdate = true;
    } else if (this.dm) this.dm.count = 0;
  }
  settle(b) {
    // exact rest: lowest vertex on the ground under it (no floating, no sinking), then frozen
    const o = b.obj; o.updateMatrixWorld(true); let lo = Infinity;
    o.traverse(m => { if (!m.isMesh) return; const P = m.geometry.attributes.position, st = Math.max(1, P.count / 400 | 0); for (let i = 0; i < P.count; i += st) { _v.fromBufferAttribute(P, i).applyMatrix4(m.matrixWorld); const d = _v.y - this.ground(_v.x, _v.z); if (d < lo) lo = d; } });
    if (isFinite(lo)) o.position.y -= lo - 0.004;
    o.updateMatrixWorld(true); o.matrixAutoUpdate = false; b.asleep = true;
    if (b.bleed && this.g.blood) { const p = b.cutLocal ? _v.copy(b.cutLocal).applyMatrix4(o.matrixWorld) : _v.copy(o.position), r = 0.08 + Math.random() * 0.1 * b.bleed;
      this.g.blood.add(p.x, this.ground(p.x, p.z) + 0.012, p.z, Math.random() * 6.3, 0.03, 0.03, r, r * 1.2, r / 10); }
  }
  dispose() {
    for (const b of [...this.gibs]) this.removeGib(b);
    this.dm?.parent?.remove(this.dm); this.dm = null; this.drops.length = 0; this.emit.length = 0; this.flows.length = 0;
  }
}
