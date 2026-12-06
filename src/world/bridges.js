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
const rng = (s) => () => (s = (s * 16807) % 2147483647) / 2147483647;   /* (seeded: host and joiner see the same fall) */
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
      PI.push(box(1.6, 0.9, Wd - 0.4, 0, bed + 0.3, 0).toNonIndexed());   /* (the footing goes with the pier now: the spans drop to the bed) */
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
      // retaining walls along both sides of the cut under the deck (real.js): from the bed up to the bank behind them
      const T = this.city.terrain, RW = [];
      if (T) for (const zs of [-1, 1]) {
        const z0 = zs * (Wd / 2 + 0.35), z1 = zs * (Wd / 2 + 0.75), xs = []; for (let x = -(half + 0.3); x < half + 0.3 + 1e-6; x += (2 * half + 0.6) / Math.ceil((2 * half + 0.6) / 0.5)) xs.push(x);
        const yt = xs.map(x => { const c = Math.cos(ang), sn = Math.sin(ang), wx = b.x + x * c + zs * (Wd / 2 + 0.95) * sn, wz = b.z - x * sn + zs * (Wd / 2 + 0.95) * c; return Math.min(top - 0.3, Math.max(bed + 0.3, T.heightAt(wx, wz) + 0.08)); });
        for (let k = 0; k < xs.length - 1; k++) {
          const xa = xs[k], xb = xs[k + 1], ya = yt[k], yb = yt[k + 1], y0 = bed - 0.3;
          const quad = (p0, p1, p2, p3) => { const f = zs > 0; RW.push(...p0, ...(f ? p2 : p1), ...(f ? p1 : p2), ...p0, ...(f ? p3 : p2), ...(f ? p2 : p3)); };
          quad([xa, y0, z0], [xb, y0, z0], [xb, yb, z0], [xa, ya, z0]);   /* face to the channel */
          quad([xa, ya, z0], [xb, yb, z0], [xb, yb, z1], [xa, ya, z1]);   /* coping */
        }
      }
      if (RW.length) { const gw = new THREE.BufferGeometry(); gw.setAttribute('position', new THREE.Float32BufferAttribute(RW, 3)); gw.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(RW.length / 3 * 2), 2)); gw.computeVertexNormals(); C.push(gw); }
      const g = new THREE.Group(); g.name = 'bridge_' + b.i; g.position.set(b.x, 0, b.z); g.rotation.y = ang;
      const fixed = new THREE.Mesh(mergeGeometries(C.map(q => q.index ? q.toNonIndexed() : q)), conc); fixed.castShadow = fixed.receiveShadow = true; g.add(fixed);
      const fs = new THREE.Mesh(mergeGeometries(S), steel); fs.castShadow = true; g.add(fs);
      const fd = new THREE.Mesh(mergeGeometries(D), dark); g.add(fd);
      const pm = new THREE.Mesh(mergeGeometries(PI), conc); pm.castShadow = pm.receiveShadow = true; g.add(pm); pm.add(new THREE.Mesh(mergeGeometries(PD), dark));
      // what is left of the pier after a collapse: broken blocks of the cap and footing on the bed either side of the fallen deck
      const RB = [], rr = rng(b.i * 131 + 7);
      for (const zs of [-1, 1]) for (let k = 0; k < 3; k++) {
        const gq = new THREE.DodecahedronGeometry(1, 0), pa = gq.attributes.position, sx = 0.5 + rr() * 0.4, sy = 0.35 + rr() * 0.25, sz = 0.45 + rr() * 0.4;
        for (let v = 0; v < pa.count; v++) pa.setXYZ(v, pa.getX(v) * sx * (0.85 + rr() * 0.3), pa.getY(v) * sy * (0.85 + rr() * 0.3), pa.getZ(v) * sz * (0.85 + rr() * 0.3));
        RB.push(gq.rotateY(rr() * 3).rotateZ((rr() - 0.5) * 0.5).translate((rr() - 0.5) * 2.2, bed + sy * 0.55, zs * (Wd / 2 + 1.3 + k * 0.8 + rr() * 0.3)).toNonIndexed());
      }
      const rubble = new THREE.Mesh(mergeGeometries(RB), conc); rubble.geometry.computeVertexNormals(); rubble.visible = false; rubble.castShadow = rubble.receiveShadow = true; g.add(rubble);
      b.pier = fixed; b.pierMesh = pm; b.rubble = rubble; b.halves = [];
      // halves hinge at the bottom of the beam ends on the abutment seats (a hinge at deck level pushed the beam ends into the seat)
      const P = bot - 0.62; b.half = half; b.P = P; b.Ht = top - P; b.top = top;
      for (const h of halves) {
        const piv = new THREE.Group(); piv.position.set(h.sd * half, P, 0); g.add(piv);
        const mc = new THREE.Mesh(h.c.translate(-h.sd * half, -P, 0), conc), ms = new THREE.Mesh(h.s.translate(-h.sd * half, -P, 0), steel), md = new THREE.Mesh(h.d.translate(-h.sd * half, -P, 0), dark);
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
    // bridges v4: the pier is blown out and both halves FALL - each a slab hinged on its abutment seat, swinging down under
    // gravity (a rod pinned at one end: angular acc. 3 g cos(th) / 2 L) until its underside meets the channel bed / bank or the
    // other half, bouncing a little; the second half lets go a moment after the first. Spray, dust and broken concrete when a
    // span strikes; whoever stood on it rides it down (groundHeight follows the falling slab) and is hit when it lands.
    const R = rng(b.i * 977 + 31);
    for (const h of b.halves || []) Object.assign(h, { th: 0, w: 0, delay: 0.08 + R() * 0.12, sink: 0.12 + R() * 0.25, rest: false, hits: 0, roll: 0, rollT: (R() - 0.5) * 0.05 });
    if (b.halves?.length === 2) b.halves[R() < 0.5 ? 0 : 1].delay += 0.18 + R() * 0.3;
    if (b.pierMesh) { b.pierMesh.visible = false; b.rubble.visible = true; }
    // road surface over the gap: cut away; nav: no vehicle crosses here any more
    const U = this.cutU, n = U.uBrN.value; if (n < 8) {
      U.uBrSeg.value[n].set(b.x - b.ux * b.span / 2, b.z - b.uz * b.span / 2, b.x + b.ux * b.span / 2, b.z + b.uz * b.span / 2); U.uBrW.value[n] = b.hw + 0.8; U.uBrN.value = n + 1;
    }
    const nav = this.city.nav; if (nav?.veh) {
      for (let a = -b.span / 2; a <= b.span / 2; a += 0.5) for (let s = -b.hw - 1; s <= b.hw + 1; s += 0.5) { const k = nav.idx(b.x + b.ux * a - b.uz * s, b.z + b.uz * a + b.ux * s); if (k >= 0) { nav.veh[k] = 2; if (this.city.water) this.city.water[k] = 1; } }
      nav.vehDirty = true;
    }
    const F = b.fall = { t: 0, host: !!game, veh: [], men: [] }; (this.active ||= []).push(b); this.anyDown = true;
    const fx = this.city.game?.fx, P = new THREE.Vector3(b.x, b.bedY + 1.2, b.z), Wd = b.Wd || 2 * b.hw + 2.6;
    // the pier goes: water thrown up round it, its concrete broken and flung out (local fx: run on every client)
    if (fx && b.halves) {
      fx.waterBurst?.(P.clone().setY(this.city.waterY?.(b.x, b.z) ?? b.bedY + 0.8), 2.2);
      for (let k = 0; k < 22; k++) { const z = (R() - 0.5) * Wd, w = this.world(b, (R() - 0.5) * 1.2, z), sp = 2 + R() * 5; this.chunk(fx, b, w[0], b.bedY + 1 + R(), w[1], (R() - 0.5) * sp * b.ux - Math.sign(z) * sp * 0.6 * b.uz, 3 + R() * 6, (R() - 0.5) * sp * b.uz + Math.sign(z) * sp * 0.6 * b.ux, 0.14 + R() * 0.4); }
    }
    if (!game) return;
    game.fx?.explosion?.(new THREE.Vector3(b.x, b.deckY - 0.6, b.z), 1.2, { dust: [0.66, 0.63, 0.58] }); game.sfx?.('explosion_medium', P, { gain: 1, power: 2 });
    // whatever stood on the deck goes down with it: vehicles stop where they are and are wrecked when their half strikes
    const side = (x, z) => { const dx = x - b.x, dz = z - b.z, a = dx * b.ux + dz * b.uz; return Math.abs(a) < b.span / 2 && Math.abs(-dx * b.uz + dz * b.ux) < b.hw + 1.5 ? (a >= 0 ? 1 : -1) : 0; };
    for (const v of game.vehicles || []) { if (v.destroyed) continue; const sd = side(v.pos.x, v.pos.z); if (sd) { v.halt?.(); v.speed = 0; F.veh.push({ v, sd }); } }
    for (const sq of game.squads || []) for (const s of sq.soldiers) { if (!s.alive || s.inside) continue; const sd = side(s.pos.x, s.pos.z); if (sd) F.men.push({ s, sd }); }
    if (game.side === undefined && game.hud?.alert) game.hud.alert('A bridge has been destroyed', 'bad');
  }
  // local (x along the road from the centre, z across) -> world [x, z]
  world(b, X, Z) { return [b.x + X * b.ux - Z * b.uz, b.z + X * b.uz + Z * b.ux]; }
  // a concrete lump that splashes into the channel and sinks to its bed
  chunk(fx, b, x, y, z, vx, vy, vz, s) { fx.fragment?.('chunk', x, y, z, vx, vy, vz, s, b.bedY, this.city.waterY?.(x, z) ?? null); }
  // top of a fallen (or falling) span at world (x, z), or null off it
  slabY(x, z) {
    if (!this.anyDown) return null;
    for (const b of this.list) {
      if (!b.down || !b.halves) continue;
      const dx = x - b.x, dz = z - b.z, a = dx * b.ux + dz * b.uz, s = -dx * b.uz + dz * b.ux;
      if (Math.abs(a) > b.half || Math.abs(s) > b.Wd / 2) continue;
      const h = b.halves[a >= 0 ? (b.halves[0].sd > 0 ? 0 : 1) : (b.halves[0].sd < 0 ? 0 : 1)], sn = Math.sin(h.th), cs = Math.cos(h.th);
      const u = Math.max(0, (b.half - Math.abs(a) - b.Ht * sn) / cs); if (u > b.half - 0.02) continue;
      return b.P - u * sn + b.Ht * cs - s * Math.sin(h.roll);
    }
    return null;
  }
  // does half h (at its current angle) touch the ground under it or the other half?
  contact(b, h) {
    const sn = Math.sin(h.th), cs = Math.cos(h.th), sd = h.sd, L = b.half - 0.02, T = this.city.terrain;
    for (let u = 1.2; u < L + 0.37; u += 0.75) {
      const uu = Math.min(u, L), X = sd * (b.half - uu * cs), Y = b.P - uu * sn;
      for (const Z of [-b.Wd / 2 + 0.3, 0, b.Wd / 2 - 0.3]) { const w = this.world(b, X, Z), gy = T ? T.heightAt(w[0], w[1]) : b.bedY; if (gy < b.P - 0.1 && Y < gy - h.sink) return true; }   /* (ground up in the beams = bank fill behind the abutment walls: not a contact) */
    }
    const o = b.halves.find(q => q !== h); if (!o || o.th < 0.1 || h.th < 0.1) return false;   /* (the first few degrees: the broken ends crush past each other at the joint - hinged at the bottom, their top edges swing together) */
    const inside = (q, X, Y) => { const a = q.sd * q.th, px = X - q.sd * b.half, py = Y - b.P, lx = px * Math.cos(a) + py * Math.sin(a), ly = -px * Math.sin(a) + py * Math.cos(a), u = -q.sd * lx; return u > 0 && u < L && ly > 0 && ly < b.Ht; };
    const corner = (q, ly) => { const s2 = Math.sin(q.th), c2 = Math.cos(q.th); return [q.sd * (b.half - L * c2 - ly * s2), b.P - L * s2 + ly * c2]; };
    for (const ly of [0, b.Ht]) { if (inside(o, ...corner(h, ly)) || inside(h, ...corner(o, ly))) return true; }
    return false;
  }
  // a span strikes: spray / dust along its broken end, lumps of concrete, the sound; the men on it are hit
  impact(b, h, v) {
    const g = this.city.game, fx = g?.fx, R = Math.random, first = !h.hits++; if (!fx) return;
    const sn = Math.sin(h.th), cs = Math.cos(h.th), L = b.half - 0.02, X = h.sd * (b.half - L * cs), Y = b.P - L * sn, k = Math.min(1, v / 6);
    const c = this.world(b, X, 0), wy = this.city.waterY?.(c[0], c[1]);
    for (let z = -b.Wd / 2 + 0.6; z <= b.Wd / 2 - 0.6; z += 1.4) { const w = this.world(b, X, z); if (wy != null) fx.splash?.({ x: w[0], y: wy, z: w[1] }, first ? 2.5 : 1.2); }
    if (first && wy != null) fx.waterBurst?.(new THREE.Vector3(c[0], wy, c[1]), 0.6 + k);
    for (let n = 0; n < (first ? 12 : 4); n++) { const z = (R() - 0.5) * b.Wd, w = this.world(b, X + (R() - 0.5) * 1.5, z), out = Math.sign(z) * (1.5 + R() * 3) * k; this.chunk(fx, b, w[0], Y + b.Ht * 0.6, w[1], -out * b.uz + (R() - 0.5) * 2 * b.ux, (1.5 + R() * 3.5) * k, out * b.ux + (R() - 0.5) * 2 * b.uz, 0.1 + R() * 0.25); }
    if (!b.fall.host) return;
    const at = new THREE.Vector3(c[0], Y + b.Ht, c[1]);
    fx.dustCloud?.(at, b.Wd * 0.8, 1.2 + k, first ? 16 : 5, [0.64, 0.62, 0.58]);
    g.sfx?.(first ? 'collapse' : 'debris', at, { gain: first ? 1 : 0.5 });
    if (!first) return;
    for (const e of b.fall.veh) if (e.sd === h.sd && !e.v.destroyed) { e.v.hp = 0; e.v.knockOut?.(false); }
    for (const e of b.fall.men) if (e.sd === h.sd && e.s.alive) g.combat?.hitSoldier?.(e.s, { dmg: [10, 70], type: 'blast' }, at, true, null);
  }
  // per frame (game.js): the falling spans
  tick(dt) {
    const A = this.active; if (!A?.length) return;
    dt = Math.min(dt, 0.05);
    for (let i = A.length - 1; i >= 0; i--) {
      const b = A[i], F = b.fall; F.t += dt; let busy = false;
      for (const h of b.halves) {
        if (h.hits) h.roll += (h.rollT - h.roll) * Math.min(1, dt * 5);
        if (!h.rest && F.t >= h.delay) {
          for (let k = 0; k < 4 && !h.rest; k++) {
            const sdt = dt / 4, th0 = h.th;
            h.w += 3 * 9.8 * Math.cos(h.th) / (2 * b.half) * sdt; h.th += h.w * sdt;
            if (this.contact(b, h)) { h.th = th0; const v = Math.abs(h.w) * b.half; this.impact(b, h, v); h.w = -h.w * 0.2; if (Math.abs(h.w) * b.half < 0.6) { h.w = 0; h.rest = true; } }
          }
        }
        h.piv.rotation.set(h.roll, 0, h.sd * h.th);
        busy ||= !h.rest || Math.abs(h.roll - h.rollT) > 1e-3;
      }
      // vehicles on the spans ride them down (their own update only lerps toward the ground, wrecks not at all)
      const gh = this.city.groundHeight;
      for (const { v } of F.veh) {
        const def = v.def || {}, Lv = (def.length || 6) * 0.42, W = (def.width || 2.8) * 0.4, sh = Math.sin(v.heading), ch = Math.cos(v.heading);
        const hF = gh(v.pos.x + sh * Lv, v.pos.z + ch * Lv), hB = gh(v.pos.x - sh * Lv, v.pos.z - ch * Lv), hR = gh(v.pos.x + ch * W, v.pos.z - sh * W), hL = gh(v.pos.x - ch * W, v.pos.z + sh * W);
        v.pos.y = Math.max((hF + hB) / 2, (hL + hR) / 2); v.pitch = Math.atan2(hB - hF, 2 * Lv); v.roll = Math.atan2(hR - hL, 2 * W); v.sync?.();
      }
      if (!busy) { A.splice(i, 1); b.fall.veh.length = 0; b.fall.men.length = 0; }
    }
  }
}

