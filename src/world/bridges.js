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
// weathered concrete / rusty steel: world-space stains, a darker damp band low down (the water line), vertical rain streaks
const _wm = new Map();
function weathered(mat, kind) {
  if (_wm.has(mat)) return _wm.get(mat); const m = mat.clone(); _wm.set(mat, m);
  m.customProgramCacheKey = () => 'bridge_' + kind;
  m.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vBW;').replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvBW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vBW;
      float bh(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      float bn(vec3 x) { vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(mix(mix(bh(i), bh(i + vec3(1, 0, 0)), f.x), mix(bh(i + vec3(0, 1, 0)), bh(i + vec3(1, 1, 0)), f.x), f.y), mix(mix(bh(i + vec3(0, 0, 1)), bh(i + vec3(1, 0, 1)), f.x), mix(bh(i + vec3(0, 1, 1)), bh(i + vec3(1, 1, 1)), f.x), f.y), f.z); }`)
      .replace('#include <color_fragment>', kind === 'conc' ? `#include <color_fragment>
      { float st = bn(vBW * 0.9) * 0.6 + bn(vBW * 3.1) * 0.4, streak = bn(vec3(vBW.x * 7.0, vBW.y * 0.6, vBW.z * 7.0)), damp = 1.0 - smoothstep(-1.3, -0.4, vBW.y);
        diffuseColor.rgb *= 0.82 + 0.3 * st - 0.14 * smoothstep(0.55, 0.9, streak) - 0.28 * damp;
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.85, 0.9, 0.78), damp * 0.6); }` : `#include <color_fragment>
      { float r = smoothstep(0.45, 0.85, bn(vBW * 4.0) * 0.7 + bn(vBW * 13.0) * 0.3); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.29, 0.16, 0.08), r * 0.75); }`);
  };
  return m;
}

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
    const conc = weathered(mats.concrete, 'conc'), steel = weathered(mats.steel, 'steel'), dark = mats.dark || new THREE.MeshStandardMaterial({ color: 0x1c1d1b, roughness: 0.8, metalness: 0.3 });
    const box = (w, h, d, x, y, z, ry = 0, rz = 0) => { const g = new THREE.BoxGeometry(w, h, d); if (rz) g.rotateZ(rz); if (ry) g.rotateY(ry); return g.translate(x, y, z); };
    for (const b of this.list) {
      if (b.group) continue;
      // local frame: x along the road (span), z across, y up; deck top = road level
      const L = b.span, half = L / 2, Wd = 2 * b.hw + 2.6, top = b.deckY, th = 0.45, bot = top - th, bed = b.bedY, ang = Math.atan2(-b.uz, b.ux);
      const FW = 0.9, kerbH = 0.18, railZ = Wd / 2 - 0.12, rTop = top + kerbH + 1.05;
      const C = [], S = [], D = [], PI = [], halves = [];
      for (const sd of [-1, 1]) {
        const hc = [], hs = [], hd = [], X = (x) => sd * x, mid = sd * half / 2, Lh = half - 0.02;   /* (2 cm joint at the pier) */
        hc.push(box(Lh, th, Wd, mid, top - th / 2, 0));                                               // deck slab
        for (const z of [-Wd / 2 + 0.9, -Wd / 6, Wd / 6, Wd / 2 - 0.9]) {                             // beams: web + bottom flange
          hc.push(box(Lh, 0.62, 0.26, mid, bot - 0.31, z), box(Lh, 0.12, 0.56, mid, bot - 0.62 + 0.06, z));
        }
        for (const zs of [-1, 1]) {
          hc.push(box(Lh, 0.42, 0.16, mid, top - 0.16, zs * (Wd / 2 + 0.06)));                        // edge cornice (fascia), proud of the deck
          hc.push(box(Lh, kerbH, FW, mid, top + kerbH / 2, zs * (Wd / 2 - FW / 2)));                  // raised footway
          hc.push(box(Lh, kerbH + 0.04, 0.16, mid, top + (kerbH + 0.04) / 2, zs * (Wd / 2 - FW - 0.08)));   // kerb stone along it
          for (let x = 1.6; x < half - 0.8; x += 3.4) hd.push(new THREE.CylinderGeometry(0.05, 0.05, 0.32, 8).translate(X(x), top - 0.44, zs * (Wd / 2 - 0.15)));   // drain spouts
          // railing: posts spaced evenly from the joint to the abutment end (both ends get one), three rails between the end posts
          const n = Math.max(2, Math.ceil((half - 0.35) / 1.7)), x0 = 0.18, x1 = half - 0.18, step = (x1 - x0) / n;
          for (let i = 0; i <= n; i++) hs.push(box(0.08, rTop - top - kerbH + 0.02, 0.08, X(x0 + i * step), (top + kerbH + rTop) / 2, zs * railZ));
          for (const [yy, hh, ww] of [[rTop, 0.07, 0.1], [top + kerbH + 0.62, 0.05, 0.05], [top + kerbH + 0.22, 0.05, 0.05]]) hs.push(box(x1 - x0, hh, ww, sd * (x0 + x1) / 2, yy, zs * railZ));
          hs.push(box(0.16, 0.06, 0.16, X(x0), top + kerbH + 0.03, zs * railZ), box(0.16, 0.06, 0.16, X(x1), top + kerbH + 0.03, zs * railZ));   // base plates at the ends
        }
        hd.push(box(0.18, 0.025, Wd - 2 * FW - 0.3, X(half - 0.09), top + 0.012, 0));                // expansion joint (steel) at the abutment end
        halves.push({ sd, c: mergeGeometries(hc), s: mergeGeometries(hs), d: mergeGeometries(hd) });
      }
      // pier: footing in the water, two columns, cap beam, bearing pads under each beam
      const colH = bot - 0.62 - 0.55 - (bed + 0.6);
      C.push(box(1.6, 0.9, Wd - 0.4, 0, bed + 0.3, 0));
      for (const z of [-Wd / 2 + 1.5, 0, Wd / 2 - 1.5]) PI.push(new THREE.CylinderGeometry(0.36, 0.4, colH, 16).translate(0, bed + 0.6 + colH / 2, z).toNonIndexed());
      PI.push(box(1.1, 0.55, Wd - 0.3, 0, bot - 0.62 - 0.275, 0).toNonIndexed());
      const PD = []; for (const sd of [-1, 1]) for (const z of [-Wd / 2 + 0.9, -Wd / 6, Wd / 6, Wd / 2 - 0.9]) PD.push(box(0.32, 0.06, 0.4, sd * 0.3, bot - 0.62 - 0.03, z));   /* (pier bearings: go with the pier - they floated over the river after a collapse) */
      // abutments: bank seat + front wall into the bank, wing walls splayed back along the banks, bearings
      for (const sd of [-1, 1]) {
        const ax = sd * (half + 0.55);
        C.push(box(1.5, top - bed + 0.4, Wd + 0.6, ax, (top + bed - 0.4) / 2 - 0.02, 0));
        C.push(box(0.5, 0.35, Wd + 0.6, sd * (half + 0.05), bot - 0.62 - 0.17, 0));
        for (const zs of [-1, 1]) {
          const wl = 4.2, wa = zs * sd * 0.55, wx = ax + sd * Math.cos(0.55) * wl / 2, wz = zs * (Wd / 2 + 0.15) + zs * Math.sin(0.55) * wl / 2;
          C.push(box(wl, top - bed + 0.2, 0.4, wx, (top + bed) / 2 - 0.15, wz, -wa));
          // railing terminal: an end post on the abutment, rails sloping down into a concrete anchor block on the approach
          const ex = sd * (half + 0.35), tx = sd * (half + 2.6), ez = zs * railZ, dy = rTop - (top + 0.35), dx = Math.abs(tx - ex), sl = Math.atan2(dy, dx);
          S.push(box(0.12, rTop - top + 0.02, 0.12, ex, (top + rTop) / 2, ez));
          for (const [y0, hh] of [[rTop, 0.07], [top + kerbH + 0.62, 0.05]]) { const yEnd = top + 0.32 + (y0 - rTop) * 0.25, ddy = y0 - yEnd, len = Math.hypot(dx, ddy); S.push(box(len, hh, 0.07, (ex + tx) / 2, (y0 + yEnd) / 2, ez, 0, -sd * Math.atan2(ddy, dx))); }
          C.push(box(0.55, 0.55, 0.5, tx + sd * 0.15, top + 0.1, ez));
          D.push(box(0.3, 0.02, 0.3, sd * (half + 0.4), top + 0.001, ez));
        }
        for (const z of [-Wd / 2 + 0.9, -Wd / 6, Wd / 6, Wd / 2 - 0.9]) D.push(box(0.32, 0.06, 0.4, sd * (half - 0.15), bot - 0.62 - 0.03, z));
      }
      const g = new THREE.Group(); g.name = 'bridge_' + b.i; g.position.set(b.x, 0, b.z); g.rotation.y = ang;
      const fixed = new THREE.Mesh(mergeGeometries(C.map(q => q.index ? q.toNonIndexed() : q)), conc); fixed.castShadow = fixed.receiveShadow = true; g.add(fixed);
      const fs = new THREE.Mesh(mergeGeometries(S), steel); fs.castShadow = true; g.add(fs);
      const fd = new THREE.Mesh(mergeGeometries(D), dark); g.add(fd);
      const pm = new THREE.Mesh(mergeGeometries(PI), conc); pm.castShadow = pm.receiveShadow = true; g.add(pm); pm.add(new THREE.Mesh(mergeGeometries(PD), dark));
      // what is left of the pier after a collapse: a column lying across the footing, half in the water (hidden till then)
      const fallen = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.4, colH, 16).rotateZ(Math.PI / 2 - 0.25).rotateY(0.5).translate(0.8, bed + 0.75, -0.6), conc); fallen.visible = false; fallen.castShadow = true; g.add(fallen);
      b.pier = fixed; b.pierMesh = pm; b.pierFallen = fallen; b.halves = [];
      for (const h of halves) {
        const piv = new THREE.Group(); piv.position.set(h.sd * half, 0, 0); g.add(piv);   /* (pivot at the abutment: the half hinges down from there) */
        const mc = new THREE.Mesh(h.c.translate(-h.sd * half, 0, 0), conc), ms = new THREE.Mesh(h.s.translate(-h.sd * half, 0, 0), steel), md = new THREE.Mesh(h.d.translate(-h.sd * half, 0, 0), dark);
        mc.castShadow = mc.receiveShadow = ms.castShadow = true; piv.add(mc, ms, md); b.halves.push({ piv, sd: h.sd });
      }
      scene.add(g); b.group = g; b.ang = ang; b.Wd = Wd;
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
    if (b.pierMesh) { b.pierMesh.visible = false; b.pierFallen.visible = true; }   /* (the pier is knocked out; the abutments stay) */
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
