import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ROAD_Y } from './roadmesh.js';

// Road bridges over the generated maps' rivers (bridges v1, owner: 'add bridge destruction').  Where a road crosses a river the
// water runs on under it in a narrow channel cut through the old dam, spanned by a small reinforced-concrete beam bridge - the
// usual crossing of a steppe river: deck slab on three beams, a pier mid-stream, abutments in the banks, kerbs and a steel
// railing.  The road surface itself (roadmesh, at ROAD_Y) lies on the deck.
// Shelling wears a bridge down (hp); when it goes, the deck breaks at the pier and both halves drop into the channel - a water
// burst, dust, the road surface over the gap cut away (road materials discard inside the gap), vehicles cannot cross there
// any more (nav.veh 2), anything standing on the deck goes down with it.  Multiplayer: the host's collapse is a world event
// ('br', net/battle.js).
const HP = 100;

export class Bridges {
  constructor(city) {
    this.city = city; this.list = [];
    // road materials: per collapsed bridge a segment (ax, az, bx, bz) + half width where the road surface is not drawn
    this.cutU = { uBrSeg: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, 0, 0)) }, uBrW: { value: new Float32Array(8) }, uBrN: { value: 0 } };
  }
  // c: crossing centre [x, z], u: unit road direction [ux, uz], hw: road half width, span: gap length along the road, bedY: channel floor
  add(c, u, hw, span, bedY) {
    const b = { i: this.list.length, x: c[0], z: c[1], ux: u[0], uz: u[1], hw, span, bedY, hp: HP, down: false, deckY: ROAD_Y - 0.02 };
    this.list.push(b); return b;
  }
  // the bridge whose deck covers (x, z), intact, or null
  at(x, z, pad = 0) {
    for (const b of this.list) {
      if (b.down) continue;
      const dx = x - b.x, dz = z - b.z, a = dx * b.ux + dz * b.uz, s = -dx * b.uz + dz * b.ux;
      if (Math.abs(a) <= b.span / 2 + pad && Math.abs(s) <= b.hw + 0.7 + pad) return b;
    }
    return null;
  }
  build(scene, mats) {
    const conc = mats.concrete, steel = mats.steel;
    for (const b of this.list) {
      if (b.group) continue;
      const L = b.span, Wd = 2 * b.hw + 1.4, top = b.deckY, th = 0.5, bot = top - th, ang = Math.atan2(-b.uz, b.ux);
      const place = (g, x, y, z) => g.translate(x, y, z);
      const C = [], S = [];
      // deck halves (local x along the road, z across), beams, kerbs, railing - built per half so a half can drop as one piece
      const halves = [];
      for (const sd of [-1, 1]) {
        const hc = [], hs = [];
        hc.push(place(new THREE.BoxGeometry(L / 2, th, Wd), sd * L / 4, top - th / 2, 0));
        for (const z of [-Wd / 2 + 0.6, 0, Wd / 2 - 0.6]) hc.push(place(new THREE.BoxGeometry(L / 2, 0.55, 0.45), sd * L / 4, bot - 0.275, z));
        for (const z of [-Wd / 2 + 0.25, Wd / 2 - 0.25]) hc.push(place(new THREE.BoxGeometry(L / 2, 0.25, 0.5), sd * L / 4, top + 0.12, z));
        for (const z of [-Wd / 2 + 0.12, Wd / 2 - 0.12]) {
          for (let x = 0.4; x <= L / 2 - 0.2; x += 1.9) hs.push(place(new THREE.BoxGeometry(0.07, 0.85, 0.07), sd * x, top + 0.25 + 0.42, z));
          hs.push(place(new THREE.BoxGeometry(L / 2, 0.08, 0.08), sd * L / 4, top + 1.1, z), place(new THREE.BoxGeometry(L / 2, 0.06, 0.05), sd * L / 4, top + 0.65, z));
        }
        halves.push({ sd, c: mergeGeometries(hc), s: mergeGeometries(hs) });
      }
      // pier mid-stream (two columns + cap) and the abutments in the banks
      for (const z of [-Wd / 2 + 1.1, Wd / 2 - 1.1]) C.push(place(new THREE.CylinderGeometry(0.38, 0.42, bot - 0.55 - b.bedY + 0.3, 14), 0, (bot - 0.55 + b.bedY - 0.3) / 2, z));
      C.push(place(new THREE.BoxGeometry(0.9, 0.5, Wd - 0.6), 0, bot - 0.55 - 0.25, 0));
      for (const sd of [-1, 1]) C.push(place(new THREE.BoxGeometry(1.4, top - b.bedY + 0.5, Wd + 0.8), sd * (L / 2 + 0.5), (top + b.bedY - 0.5) / 2, 0));
      const g = new THREE.Group(); g.name = 'bridge_' + b.i; g.position.set(b.x, 0, b.z); g.rotation.y = ang;
      const fixed = new THREE.Mesh(mergeGeometries(C), conc); fixed.castShadow = fixed.receiveShadow = true; g.add(fixed);
      b.pier = fixed; b.halves = [];
      for (const h of halves) {
        const piv = new THREE.Group(); piv.position.set(h.sd * L / 2, 0, 0); g.add(piv);   /* (pivot at the abutment: the half hinges down from there) */
        const mc = new THREE.Mesh(h.c.translate(-h.sd * L / 2, 0, 0), conc), ms = new THREE.Mesh(h.s.translate(-h.sd * L / 2, 0, 0), steel);
        mc.castShadow = mc.receiveShadow = ms.castShadow = true; piv.add(mc, ms); b.halves.push({ piv, sd: h.sd });
      }
      scene.add(g); b.group = g; b.ang = ang;
    }
  }
  // road materials: cut the surface over a fallen span
  patchRoad(mat) {
    const prev = mat.onBeforeCompile, key = mat.customProgramCacheKey?.bind(mat), U = this.cutU;
    mat.onBeforeCompile = (sh, r) => {
      prev?.call(mat, sh, r); Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vBrW;').replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvBrW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vBrW; uniform vec4 uBrSeg[8]; uniform float uBrW[8]; uniform int uBrN;')
        .replace('void main() {', `void main() {
          for (int i = 0; i < 8; i++) { if (i >= uBrN) break; vec2 a = uBrSeg[i].xy, b = uBrSeg[i].zw, p = vBrW.xz, ab = b - a; float t = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-4), 0.0, 1.0); if (length(p - a - ab * t) < uBrW[i]) discard; }`);
    };
    mat.customProgramCacheKey = () => 'brcut|' + (key ? key() : '');
  }
  // shelling: hp down by blast power and distance; the span goes at 0
  blast(at, power) {
    for (const b of this.list) {
      if (b.down) continue;
      const dx = at.x - b.x, dz = at.z - b.z, a = Math.abs(dx * b.ux + dz * b.uz), s = Math.abs(-dx * b.uz + dz * b.ux);
      const d = Math.hypot(Math.max(0, a - b.span / 2), Math.max(0, s - b.hw - 0.7)); if (d > 4 + power * 2 || at.y > b.deckY + 4 || at.y < b.bedY - 1) continue;
      b.hp -= power * 38 * Math.max(0.15, 1 - d / (4 + power * 2));
      if (b.hp <= 0) this.city.collapseBridge(b.i);
    }
  }
  collapse(i, game) {
    const b = this.list[i]; if (!b || b.down) return; b.down = true; b.hp = 0;
    // both halves hinge down at their abutments until the broken ends lie in the channel; the pier is gone
    const drop = b.deckY - (b.bedY + 0.35), tilt = Math.asin(Math.min(0.9, drop / (b.span / 2)));
    for (const h of b.halves) h.piv.rotation.z = h.sd * tilt * (0.85 + Math.random() * 0.2);
    b.pier.geometry.dispose(); b.pier.geometry = new THREE.BoxGeometry(0.01, 0.01, 0.01);   /* (pier knocked out) */
    // road surface over the gap: cut away; nav: no vehicle crosses here any more
    const U = this.cutU, n = U.uBrN.value; if (n < 8) {
      U.uBrSeg.value[n].set(b.x - b.ux * b.span / 2, b.z - b.uz * b.span / 2, b.x + b.ux * b.span / 2, b.z + b.uz * b.span / 2); U.uBrW.value[n] = b.hw + 0.8; U.uBrN.value = n + 1;
    }
    const nav = this.city.nav; if (nav?.veh) {
      for (let a = -b.span / 2; a <= b.span / 2; a += 0.5) for (let s = -b.hw - 1; s <= b.hw + 1; s += 0.5) { const k = nav.idx(b.x + b.ux * a - b.uz * s, b.z + b.uz * a + b.ux * s); if (k >= 0) { nav.veh[k] = 2; if (this.city.water) this.city.water[k] = 1; } }
      nav.vehDirty = true;
    }
    if (!game) return;
    const P = new THREE.Vector3(b.x, b.bedY + 1.2, b.z);
    game.fx?.waterBurst?.(P, 2.2); game.fx?.explosion?.(new THREE.Vector3(b.x, b.deckY, b.z), 1.2, { dust: [0.66, 0.63, 0.58] }); game.sfx?.('explosion_medium', P, { gain: 1, power: 2 });
    // whatever stood on the deck goes down with it
    for (const v of game.vehicles || []) { if (v.destroyed) continue; const dx = v.pos.x - b.x, dz = v.pos.z - b.z; if (Math.abs(dx * b.ux + dz * b.uz) < b.span / 2 && Math.abs(-dx * b.uz + dz * b.ux) < b.hw + 1.5) { v.hp = 0; v.knockOut?.(false); } }
    for (const sq of game.squads || []) for (const s of sq.soldiers) { if (!s.alive || s.inside) continue; const dx = s.pos.x - b.x, dz = s.pos.z - b.z; if (Math.abs(dx * b.ux + dz * b.uz) < b.span / 2 && Math.abs(-dx * b.uz + dz * b.ux) < b.hw + 1) game.combat?.hitSoldier?.(s, { dmg: [10, 70], type: 'blast' }, P, true, null); }
    if (game.side === undefined && game.hud?.alert) game.hud.alert('A bridge has been destroyed', 'bad');
  }
}
