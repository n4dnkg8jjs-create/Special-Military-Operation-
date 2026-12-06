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
// Every surface is painted per pixel from anatomy (colour + a height field turned into a normal map), seamless, so a close look
// finds structure, not noise: muscle = fascicles (bundles a few mm wide in pale perimysium sheaths) of fine fibres, dark clots;
// fat = yellow lobules; bone = ivory cortex, porous, blood-smeared; marrow = spongy red; small bowel = salmon serosa, a fine vessel
// net running round it; colon = greyer, a pale taenia band; liver = dark red-brown capsule with faint lobules; lung = pink-grey
// lobules outlined darker with soot specks and haemorrhage; kidney = smooth dark red; cloth = blood-soaked weave.
function canvas(n) { const c = document.createElement('canvas'); c.width = c.height = n; return [c, c.getContext('2d')]; }
function tex(c, rep = 1) { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep, rep); t.anisotropy = 4; return t; }
const fr = x => x - Math.floor(x), hash = i => fr(Math.sin(i * 127.1 + 311.7) * 43758.5453), sst = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t, TAU = Math.PI * 2;
function vnoise(n, cells) {   // periodic value noise over n px
  const g = new Float32Array(cells * cells); for (let i = 0; i < g.length; i++) g[i] = rnd();
  const G = (i, j) => g[((j % cells + cells) % cells) * cells + ((i % cells + cells) % cells)];
  return (x, y) => { const fx = x / n * cells, fy = y / n * cells, i = Math.floor(fx), j = Math.floor(fy), tx = fx - i, ty = fy - j, sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
    return mix(mix(G(i, j), G(i + 1, j), sx), mix(G(i, j + 1), G(i + 1, j + 1), sx), sy); };
}
function fbm(n, c0 = 4) { const o = [vnoise(n, c0), vnoise(n, c0 * 2), vnoise(n, c0 * 4), vnoise(n, c0 * 8)]; return (x, y) => 0.47 * o[0](x, y) + 0.27 * o[1](x, y) + 0.16 * o[2](x, y) + 0.1 * o[3](x, y); }
function voronoi(n, cell) {   // periodic jittered-grid cells: [F1, F2, id]
  const m = Math.round(n / cell), pts = []; for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) pts.push([(i + 0.15 + rnd() * 0.7) * cell, (j + 0.15 + rnd() * 0.7) * cell]);
  return (x, y) => { const ci = Math.floor(x / cell), cj = Math.floor(y / cell); let f1 = 1e9, f2 = 1e9, id = 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const i = ci + di, j = cj + dj, ii = (i % m + m) % m, jj = (j % m + m) % m, p = pts[jj * m + ii];
      const px = p[0] + (i - ii) * cell, py = p[1] + (j - jj) * cell, d = Math.hypot(x - px, y - py); if (d < f1) { f2 = f1; f1 = d; id = jj * m + ii; } else if (d < f2) f2 = d; }
    return [f1, f2, id]; };
}
// paint a colour canvas + a height canvas from fn(x, y) -> [r, g, b, h] (0..1, sRGB)
function paint(n, fn) {
  const [c, x] = canvas(n), [hc, hx] = canvas(n), im = x.createImageData(n, n), hm = hx.createImageData(n, n);
  for (let y = 0; y < n; y++) for (let xx = 0; xx < n; xx++) { const v = fn(xx, y), o = (y * n + xx) * 4;
    im.data[o] = v[0] * 255; im.data[o + 1] = v[1] * 255; im.data[o + 2] = v[2] * 255; im.data[o + 3] = 255; hm.data[o] = hm.data[o + 1] = hm.data[o + 2] = v[3] * 255; hm.data[o + 3] = 255; }
  x.putImageData(im, 0, 0); hx.putImageData(hm, 0, 0); return { c, x, hc, hx, n };
}
function normalOf(P, k) {   // height canvas -> tangent-space normal map (seamless)
  const n = P.n, h = P.hx.getImageData(0, 0, n, n).data, [c, x] = canvas(n), im = x.createImageData(n, n), d = im.data, H = (i, j) => h[(((j + n) % n) * n + ((i + n) % n)) * 4] / 255;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const dx = (H(i + 1, j) - H(i - 1, j)) * k, dy = (H(i, j + 1) - H(i, j - 1)) * k, l = Math.hypot(dx, dy, 1), o = (j * n + i) * 4;
    d[o] = (-dx / l * 0.5 + 0.5) * 255; d[o + 1] = (dy / l * 0.5 + 0.5) * 255; d[o + 2] = (1 / l * 0.5 + 0.5) * 255; d[o + 3] = 255; }
  x.putImageData(im, 0, 0); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}
// branching vessels (random walks, thinning), on colour + height
function vessels(P, count, col, len, w0, ang = null) {
  for (let k = 0; k < count; k++) {
    const walk = (px, py, a, w, n) => { for (const [ctx, st] of [[P.x, col], [P.hx, 'rgba(255,255,255,0.5)']]) { ctx.strokeStyle = st; ctx.lineWidth = w; ctx.lineCap = 'round'; }
      let pts = [[px, py]]; for (let i = 0; i < n; i++) { a += (rnd() - 0.5) * 0.6; px += Math.cos(a) * 3.5; py += Math.sin(a) * 3.5; pts.push([px, py]);
        if (w > 0.7 && rnd() < 0.1) walk(px, py, a + (rnd() < 0.5 ? 1 : -1) * (0.5 + rnd() * 0.7), w * 0.62, (n - i) * 0.8 | 0); }
      for (const ctx of [P.x, P.hx]) { ctx.lineWidth = w; ctx.beginPath(); pts.forEach(([u, v], i) => i ? ctx.lineTo(u, v) : ctx.moveTo(u, v)); ctx.stroke(); } };
    walk(rnd() * P.n, rnd() * P.n, ang ?? rnd() * TAU, w0 * (0.7 + rnd() * 0.6), len * (0.7 + rnd() * 0.6) | 0);
  }
}
function muscleTex() {
  const n = 512, N = fbm(n), C = vnoise(n, 10), F = fbm(n, 16);
  return paint(n, (x, y) => {
    const u = x + 7 * Math.sin(TAU * (y / n * 3 + x / n)) + 3 * Math.sin(TAU * y / n * 8 + 1.3) + 14 * (N(x, y) - 0.5);
    const fw = n / 30, fu = u / fw, fi = Math.floor(fu), f = fu - fi, hs = hash(((fi % 30) + 30) % 30), edge = Math.max(0, 1 - Math.min(f, 1 - f) / 0.08);
    const fib = 0.5 + 0.5 * Math.sin(TAU * u / n * 186 + hs * 20 + 0.9 * Math.sin(TAU * y / n * 11 + hs * 9));
    const tone = 0.55 * hs + 0.7 * (F(x, y) - 0.5), clot = sst(0.5, 0.72, C(x, y));
    let r = 0.36 + 0.13 * tone + 0.06 * fib, g = 0.045 + 0.03 * tone + 0.02 * fib, b = 0.06 + 0.025 * tone;
    r = mix(r, 0.56, edge * 0.35); g = mix(g, 0.3, edge * 0.35); b = mix(b, 0.3, edge * 0.35);
    r = mix(r, 0.15, clot * 0.75); g = mix(g, 0.01, clot * 0.75); b = mix(b, 0.025, clot * 0.7);
    return [r, g, b, 0.5 + 0.14 * fib - 0.25 * edge + 0.3 * (N(x, y) - 0.5) + 0.12 * clot];
  });
}
function muscleXTex() {
  // muscle cut across: fascicle ends (a mosaic of 2-5 mm bundles in pale perimysium), fibre dots inside, clotted blood, torn pits
  const n = 512, V = voronoi(n, 20), N = fbm(n), C = fbm(n, 6), D = vnoise(n, 160), Wp = fbm(n, 8);
  return paint(n, (x0, y0) => { const x = x0 + 16 * (Wp(x0, y0) - 0.5), y = y0 + 16 * (Wp(y0 + 71, x0 + 23) - 0.5);
    const [f1, f2, id] = V(x, y), e = 1 - sst(0, 2.2, f2 - f1), dots = D(x, y), hs = hash(id), clot = sst(0.45, 0.7, C(x, y)), t = (N(x, y) - 0.5) * 0.3 + (hs - 0.5) * 0.18;
    let r = 0.31 + t + 0.05 * dots, g = 0.04 + t * 0.12 + 0.015 * dots, b = 0.06 + t * 0.1;
    r = mix(r, 0.52, e * 0.32); g = mix(g, 0.27, e * 0.32); b = mix(b, 0.27, e * 0.32);
    r = mix(r, 0.13, clot * 0.8); g = mix(g, 0.008, clot * 0.8); b = mix(b, 0.02, clot * 0.8);
    return [r, g, b, 0.55 + 0.1 * dots - 0.3 * e - 0.15 * hs + 0.1 * clot]; });
}
function fatTex() {
  const n = 256, V = voronoi(n, 8), N = fbm(n), B = vnoise(n, 6), Wp = fbm(n, 8);
  const P = paint(n, (x0, y0) => {
    const x = x0 + 9 * (Wp(x0, y0) - 0.5), y = y0 + 9 * (Wp(y0 + 37, x0 + 91) - 0.5);
    const [f1, f2, id] = V(x, y), e = sst(0, 2.0, f2 - f1), t = (hash(id) - 0.5) * 0.1 + (N(x, y) - 0.5) * 0.22, bl = sst(0.5, 0.8, B(x, y));
    let r = 0.85 + t * 0.5, g = 0.7 + t, b = 0.44 + t * 0.6; r = mix(0.76, r, e); g = mix(0.55, g, e); b = mix(0.32, b, e);
    r = mix(r, 0.5, bl * 0.75); g = mix(g, 0.07, bl * 0.75); b = mix(b, 0.06, bl * 0.75);
    return [r, g, b, 0.35 + 0.35 * e * Math.max(0, 1 - f1 / 7)];
  });
  vessels(P, 5, 'rgba(150,20,30,0.7)', 40, 1.4); return P;
}
function boneTex() {
  const n = 128, N = fbm(n), B = vnoise(n, 5), D = vnoise(n, 64);
  return paint(n, (x, y) => { const p = sst(0.72, 0.8, D(x, y)), bl = sst(0.5, 0.75, B(x, y)) * 0.9 + sst(0.6, 1, 1 - y / n) * 0.7, t = (N(x, y) - 0.5) * 0.12;
    let r = 0.9 + t - p * 0.25, g = 0.85 + t - p * 0.3, b = 0.74 + t - p * 0.3; const k = Math.min(1, bl);
    return [mix(r, 0.45, k), mix(g, 0.05, k), mix(b, 0.05, k), 0.6 - p * 0.4 + t]; });
}
function marrowTex() {
  const n = 128, V = voronoi(n, 7);
  return paint(n, (x, y) => { const [f1, f2] = V(x, y), e = 1 - sst(0, 1.6, f2 - f1), hole = sst(1.5, 4, f1);
    return [mix(0.62, 0.3, hole) * (1 - e * 0.2) + e * 0.2, mix(0.36, 0.025, hole), mix(0.24, 0.03, hole), 0.7 - hole * 0.5 + e * 0.2]; });
}
function clothTex() {
  const n = 128, N = fbm(n);
  return paint(n, (x, y) => { const w = 0.5 + 0.5 * Math.sin(TAU * x / n * 32) * Math.sin(TAU * y / n * 32), t = (N(x, y) - 0.5) * 0.25;
    const bl = sst(0.35, 0.6, N(x * 0.7 + 13, y * 0.7)); return [mix(0.25, 0.2, bl) + t * 0.3 + w * 0.03, mix(0.23, 0.04, bl) + t * 0.2 + w * 0.03, mix(0.16, 0.035, bl) + t * 0.15, 0.4 + w * 0.4]; });
}
function gutTex() {
  const n = 512, N = fbm(n), B = fbm(n, 6);
  const P = paint(n, (x, y) => { const t = (N(x, y) - 0.5) * 0.22, fold = 0.5 + 0.5 * Math.sin(TAU * x / n * 22 + 2 * Math.sin(TAU * y / n)), bl = sst(0.6, 0.75, B(x, y));
    let r = 0.78 + t, g = 0.5 + t * 0.9 - fold * 0.03, b = 0.44 + t * 0.7 - fold * 0.02;
    r = mix(r, 0.42, bl * 0.8); g = mix(g, 0.05, bl * 0.8); b = mix(b, 0.06, bl * 0.8);
    return [r, g, b, 0.5 + 0.12 * fold + 0.25 * (N(x, y) - 0.5)]; });
  vessels(P, 16, 'rgba(150,24,40,0.75)', 70, 2.2, Math.PI / 2);   // vasa recta: round the bowel (across its length)
  vessels(P, 10, 'rgba(120,40,60,0.45)', 40, 1.2);
  for (let i = 0; i < 6; i++) { P.x.fillStyle = 'rgba(228,196,120,0.6)'; P.x.beginPath(); P.x.ellipse(rnd() * n, rnd() * n, 10 + rnd() * 18, 5 + rnd() * 8, rnd() * 3, 0, 7); P.x.fill(); }
  return P;
}
function colonTex() {
  const n = 256, N = fbm(n), B = fbm(n, 5);
  const P = paint(n, (x, y) => { const t = (N(x, y) - 0.5) * 0.2, band = sst(0.035, 0.0, Math.abs(y / n - 0.2)), bl = sst(0.6, 0.76, B(x, y));
    let r = 0.72 + t, g = 0.56 + t, b = 0.5 + t * 0.8; r = mix(r, 0.88, band); g = mix(g, 0.82, band); b = mix(b, 0.7, band);
    r = mix(r, 0.4, bl * 0.8); g = mix(g, 0.05, bl * 0.8); b = mix(b, 0.06, bl * 0.8);
    return [r, g, b, 0.5 + band * 0.25 + 0.2 * (N(x, y) - 0.5)]; });
  vessels(P, 8, 'rgba(140,30,50,0.6)', 40, 1.6, Math.PI / 2); return P;
}
function liverTex() {
  const n = 256, V = voronoi(n, 8), N = fbm(n), B = vnoise(n, 5);
  return paint(n, (x, y) => { const [f1, f2] = V(x, y), e = 1 - sst(0, 1.5, f2 - f1), t = (N(x, y) - 0.5) * 0.12, bl = sst(0.6, 0.85, B(x, y));
    return [0.34 + t + e * 0.018 - bl * 0.12, 0.08 + t * 0.3 + e * 0.008 - bl * 0.045, 0.07 + t * 0.25 + e * 0.006 - bl * 0.035, 0.5 + e * 0.03 + t]; });
}
function lungTex() {
  const n = 256, V = voronoi(n, 16), N = fbm(n), B = fbm(n, 5), S = vnoise(n, 96), Wp = fbm(n, 6);
  return paint(n, (x0, y0) => { const x = x0 + 14 * (Wp(x0, y0) - 0.5), y = y0 + 14 * (Wp(y0 + 51, x0 + 13) - 0.5);
    const [f1, f2] = V(x, y), e = 1 - sst(0, 1.6, f2 - f1), t = (N(x, y) - 0.5) * 0.24, bl = sst(0.58, 0.72, B(x, y)), soot = sst(0.8, 0.86, S(x, y)) * (0.4 + e * 0.6);
    let r = 0.72 + t - e * 0.05, g = 0.48 + t * 0.9 - e * 0.05, b = 0.5 + t * 0.9 - e * 0.04;
    r = mix(r, 0.45, bl * 0.8); g = mix(g, 0.07, bl * 0.8); b = mix(b, 0.1, bl * 0.8); r = mix(r, 0.12, soot); g = mix(g, 0.1, soot); b = mix(b, 0.11, soot);
    return [r, g, b, 0.55 - e * 0.25 + 0.2 * (N(x, y) - 0.5)]; });
}
function kidneyTex() {
  const n = 128, N = fbm(n);
  return paint(n, (x, y) => { const t = (N(x, y) - 0.5) * 0.14; return [0.33 + t, 0.1 + t * 0.4, 0.08 + t * 0.3, 0.5 + t]; });
}

// ---------------------------------------------------------------- geometry
function tubeGeo(pts, rFn, segs, radial, uvLen) {   // tube along a curve, radius rFn(s 0..1, theta), uv.x along the length (every uvLen m)
  const curve = new THREE.CatmullRomCurve3(pts), F = curve.computeFrenetFrames(segs, false), L = curve.getLength(), pos = [], uv = [], idx = [];
  for (let i = 0; i <= segs; i++) { const s = i / segs, P = curve.getPointAt(s), N = F.normals[i], B = F.binormals[i];
    for (let j = 0; j <= radial; j++) { const th = j / radial * TAU, r = rFn(s, th), c = Math.cos(th), sn = Math.sin(th);
      pos.push(P.x + (N.x * c + B.x * sn) * r, P.y + (N.y * c + B.y * sn) * r, P.z + (N.z * c + B.z * sn) * r); uv.push(s * L / uvLen, j / radial); } }
  for (let i = 0; i < segs; i++) for (let j = 0; j < radial; j++) { const a = i * (radial + 1) + j, b = a + radial + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
  g.computeVertexNormals(); g.center(); return g;
}
function coil(n, step, turn, lift) { const pts = []; let p = new THREE.Vector3(), a = rnd() * TAU, b = 0; for (let i = 0; i < n; i++) { a += turn * (0.6 + rnd() * 0.8); b += (rnd() - 0.5) * lift; pts.push(p.clone()); p = p.clone().add(new THREE.Vector3(Math.cos(a) * step, Math.sin(b) * step * 0.5, Math.sin(a) * step)); } return pts; }
function blob(sx, sy, sz, amp, shape) {   // smooth organ body: displaced sphere, shape(v) may reshape the unit sphere first
  const g = new THREE.BoxGeometry(2, 2, 2, 20, 20, 20), p = g.attributes.position, N = [0, 1, 2].map(() => [rnd() * 9, rnd() * 9, rnd() * 9, 2 + rnd() * 2]);
  for (let i = 0; i < p.count; i++) { _v.fromBufferAttribute(p, i).normalize(); shape?.(_v);
    let k = 1; for (const [a, b, c, f] of N) k += amp * Math.sin(_v.x * f + a) * Math.sin(_v.y * f + b) * Math.sin(_v.z * f + c) / N.length;
    p.setXYZ(i, _v.x * sx * k, _v.y * sy * k, _v.z * sz * k); }
  return smoothN(g);
}
function smoothN(g) {   // vertex normals averaged over coincident vertices (cube-sphere face seams)
  g.computeVertexNormals(); const p = g.attributes.position, nr = g.attributes.normal, acc = new Map(), key = i => `${p.getX(i).toFixed(4)},${p.getY(i).toFixed(4)},${p.getZ(i).toFixed(4)}`;
  for (let i = 0; i < p.count; i++) { const k = key(i), a = acc.get(k) || [0, 0, 0]; a[0] += nr.getX(i); a[1] += nr.getY(i); a[2] += nr.getZ(i); acc.set(k, a); }
  for (let i = 0; i < p.count; i++) { const a = acc.get(key(i)), l = Math.hypot(a[0], a[1], a[2]) || 1; nr.setXYZ(i, a[0] / l, a[1] / l, a[2] / l); }
  return g;
}
function twoSided(g, test) {   // non-indexed copy, triangles passing test(centroid) in group 1 (fat / skin side of a flesh chunk)
  g = g.index ? g.toNonIndexed() : g; const p = g.attributes.position, uv = g.attributes.uv, nrm = g.attributes.normal, n = p.count / 3, A = [], B = [];
  for (let t = 0; t < n; t++) { _v.set(0, 0, 0); for (let k = 0; k < 3; k++) _v.add(_w.fromBufferAttribute(p, t * 3 + k)); _v.multiplyScalar(1 / 3); (test(_v) ? B : A).push(t); }
  const out = new THREE.BufferGeometry(), cp = (src, sz) => { const a = new Float32Array(p.count * sz); let o = 0; for (const t of [...A, ...B]) for (let k = 0; k < 3; k++) for (let c = 0; c < sz; c++) a[o++] = src.array[(t * 3 + k) * sz + c]; return new THREE.Float32BufferAttribute(a, sz); };
  out.setAttribute('position', cp(p, 3)); out.setAttribute('normal', cp(nrm, 3)); if (uv) out.setAttribute('uv', cp(uv, 2));
  out.addGroup(0, A.length * 3, 0); out.addGroup(A.length * 3, B.length * 3, 1); return out;
}
function stumpGeos() {
  // unit radius, +Y = out of the body.  One smooth torn muscle mass (bundles pulled out to different lengths = soft lobes on a
  // domed core), the yellow fat layer under the skin as a ring, the sleeve torn ragged and flaring, soaked dark; the long bone
  // through the middle, its end splintered, red marrow inside.  Each part keeps smooth normals (computed indexed, then merged).
  const muscle = [], fat = [], cloth = [], bone = [], marrow = [];
  const dome = new THREE.SphereGeometry(0.9, 56, 18, 0, TAU, 0, Math.PI / 2), bumps = [];
  for (let i = 0; i < 10; i++) { const a = rnd() * TAU, t = Math.acos(1 - rnd() * 0.75); bumps.push([Math.sin(t) * Math.cos(a), Math.cos(t), Math.sin(t) * Math.sin(a), 0.06 + rnd() * 0.2, 0.24 + rnd() * 0.18, rnd() * 9]); }
  { const p = dome.attributes.position; for (let i = 0; i < p.count; i++) { _v.fromBufferAttribute(p, i); _w.copy(_v).normalize(); let hgt = 0;
      for (const [x, y, z, A, sg, ph] of bumps) { const d2 = (_w.x - x) ** 2 + (_w.y - y) ** 2 + (_w.z - z) ** 2; hgt += A * Math.exp(-d2 / (sg * sg)) * (1 + 0.18 * Math.sin(_w.x * 23 + ph) * Math.sin(_w.z * 19 + ph)); }
      const rim = sst(0.0, 0.25, _w.y); p.setXYZ(i, _v.x * (1 - 0.06 * rim), _v.y * 0.36 + hgt * rim + 0.02 * Math.sin(_w.x * 31) * Math.sin(_w.z * 27) * rim, _v.z * (1 - 0.06 * rim)); } }
  { const p = dome.attributes.position, uv = dome.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) * 0.5 + 0.5, p.getZ(i) * 0.5 + 0.5); }   // (cut face seen from outside: planar)
  muscle.push(dome);
  const ring = new THREE.LatheGeometry([new THREE.Vector2(0.88, -0.04), new THREE.Vector2(1.0, -0.04), new THREE.Vector2(1.03, 0.03), new THREE.Vector2(0.98, 0.08), new THREE.Vector2(0.9, 0.06)], 48); { const p = ring.attributes.position;
    for (let i = 0; i < p.count; i++) if (p.getY(i) > 0.06) { const a = Math.atan2(p.getZ(i), p.getX(i)); p.setY(i, p.getY(i) + 0.03 * Math.sin(a * 5 + 1) + 0.02 * Math.sin(a * 13)); } }
  fat.push(ring);
  const sl = new THREE.CylinderGeometry(1.05, 1.04, 1, 48, 6, true), rag = []; for (let j = 0; j <= 48; j++) rag.push(rnd());
  { const p = sl.attributes.position; for (let i = 0; i < p.count; i++) { const a = Math.atan2(p.getZ(i), p.getX(i)), j = Math.round((a + Math.PI) / TAU * 48) % 48, t = p.getY(i) + 0.5;
      const len = 0.06 + 0.1 * (0.5 + 0.5 * Math.sin(a * 3 + 2)) + 0.26 * Math.pow(rag[j] * 0.6 + rag[(j + 1) % 48] * 0.4, 2.5), fl = 1 + 0.12 * t * t * (0.4 + rag[(j + 7) % 48]);
      p.setXYZ(i, p.getX(i) * fl + 0.015 * Math.sin(t * 9 + a * 7), -0.5 + t * (len + 0.34), p.getZ(i) * fl); } }
  cloth.push(sl);
  const L = 0.75 + rnd() * 0.2, spike = j => ((j * 7) % 5 === 0 ? 0.14 + rnd() * 0.16 : (rnd() - 0.7) * 0.1);
  const outer = new THREE.CylinderGeometry(0.25, 0.27, L, 16, 2, true), inner = new THREE.CylinderGeometry(0.16, 0.17, L, 16, 2, true), sp = []; for (let j = 0; j <= 16; j++) sp.push(spike(j)); sp[16] = sp[0];
  for (const g of [outer, inner]) { const p = g.attributes.position; for (let k = 0; k < p.count; k++) if (p.getY(k) > L * 0.49) { const a = Math.atan2(p.getZ(k), p.getX(k)), j = Math.round((a + Math.PI) / TAU * 16) % 16; p.setY(k, p.getY(k) + sp[j]); } g.translate(0, L / 2 - 0.08, 0); }
  const cap = new THREE.RingGeometry(0.16, 0.26, 16, 1); cap.rotateX(-Math.PI / 2); cap.translate(0, L - 0.1, 0);
  const pith = new THREE.CircleGeometry(0.165, 16); pith.rotateX(-Math.PI / 2); pith.translate(0, L * 0.55, 0);
  bone.push(outer, cap); marrow.push(inner, pith);
  const out = {}; for (const [k, list] of Object.entries({ muscle, fat, cloth, bone, marrow })) out[k] = mergeGeometries(list.map(g => { g.computeVertexNormals(); return g.toNonIndexed(); }));
  return out;
}

let KIT = null;
export function goreKit() {
  if (KIT) return KIT;
  SEED = 4242;
  const wet = (P, nk, rough, cc, ccr = 0.12, rep = 1, ns = 1) => { const m = new THREE.MeshPhysicalMaterial({ map: tex(P.c, rep), normalMap: normalOf(P, nk), roughness: rough, metalness: 0, clearcoat: cc, clearcoatRoughness: ccr, side: THREE.DoubleSide });
    m.normalMap.repeat.set(rep, rep); m.normalScale.set(ns, ns); return m; };
  const muscle = wet(muscleTex(), 5, 0.55, 0.38, 0.22), muscleX = wet(muscleXTex(), 5, 0.55, 0.42, 0.2, 2), fat = wet(fatTex(), 2.5, 0.45, 0.55, 0.2, 2), bone = wet(boneTex(), 3, 0.5, 0.35, 0.3), marrow = wet(marrowTex(), 4, 0.4, 0.8, 0.15);
  const cloth = wet(clothTex(), 3, 0.75, 0.25, 0.35, 3);
  const gut = wet(gutTex(), 3, 0.38, 0.75, 0.14), colon = wet(colonTex(), 3, 0.4, 0.7, 0.16), liver = wet(liverTex(), 1, 0.35, 0.65, 0.16), lung = wet(lungTex(), 3, 0.65, 0.3, 0.3), kidney = wet(kidneyTex(), 1, 0.35, 0.65, 0.16);
  const drop = new THREE.MeshStandardMaterial({ color: 0x3a0005, roughness: 0.18, metalness: 0.05 });
  const stumpGeo = stumpGeos();
  // organs (real sizes): small bowel ~2.8 cm across, ~70 cm loops; colon ~5 cm with haustra pouches and the taenia band;
  // a torn liver lobe ~16 cm; a piece of lung ~13 cm; a kidney ~11 cm; muscle chunks with skin / fat on one side
  const bowel = [0, 1].map(k => { const ph = rnd() * 9; return tubeGeo(coil(16 + k * 4, 0.055, 0.95, 1.1), (s, th) => 0.0135 * (1 + 0.07 * Math.sin(s * 70 + ph) + 0.05 * Math.sin(th * 3 + s * 30)) * (s < 0.03 || s > 0.97 ? 0.75 : 1), 180, 12, 0.12); });
  const colonGeo = tubeGeo(coil(7, 0.06, 0.5, 0.6), (s, th) => 0.025 * (1 + 0.17 * Math.abs(Math.sin(s * 22))) * (1 - 0.12 * Math.exp(-((th - 1.26) ** 2) / 0.04)), 90, 16, 0.3);
  const liverGeo = blob(0.085, 0.034, 0.062, 0.1, v => { v.y *= 0.22 + 0.78 * sst(1.15, -0.7, v.x); v.y += 0.12 * (1 - v.x * v.x); });
  const lungGeo = blob(0.065, 0.04, 0.055, 0.3, v => { v.y *= v.y < 0 ? 0.55 : 1; }), kidneyGeo = blob(0.055, 0.03, 0.026, 0.05, v => { v.x += 0.32 * Math.exp(-(v.y * v.y) / 0.12) * Math.max(0, -v.x); });
  const chunks = [0, 1, 2, 3].map(() => { const sy = 0.018 + rnd() * 0.012; return twoSided(blob(0.03 + rnd() * 0.025, sy, 0.025 + rnd() * 0.02, 0.5), c => c.y > sy * 0.7); });
  const dropGeo = new THREE.SphereGeometry(1, 6, 4);
  return KIT = { muscle, muscleX, fat, bone, marrow, cloth, gut, colon, liver, lung, kidney, drop, stumpGeo, bowel, colonGeo, liverGeo, lungGeo, kidneyGeo, chunks, dropGeo, flesh: muscle };
}
const kit = goreKit;

export function stump(r) {
  const K = kit(), g = new THREE.Group(); g.name = 'gore_stump';
  for (const k of ['muscle', 'fat', 'cloth', 'bone', 'marrow']) { const m = new THREE.Mesh(K.stumpGeo[k], k === 'muscle' ? K.muscleX : K[k]); m.castShadow = k !== 'marrow'; m.scale.setScalar(r); g.add(m); }
  return g;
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
    const R = Math.random, skin = [K.muscle, K.fat], list = [[K.bowel[0], K.gut], [K.bowel[1], K.gut], [K.colonGeo, K.colon], R() < 0.6 ? [K.liverGeo, K.liver] : [K.kidneyGeo, K.kidney],
      ...(R() < 0.5 ? [[K.lungGeo, K.lung]] : []), ...K.chunks.map(g => [g, skin]), ...K.chunks.slice(0, 1 + (R() * 3 | 0)).map(g => [g, skin])];
    for (const [geo, mat] of list) {
      const m = new THREE.Mesh(geo, mat); m.castShadow = true; m.position.copy(c).add(_v.set((Math.random() - 0.5) * 0.2, (Math.random() - 0.3) * 0.2, (Math.random() - 0.5) * 0.2));
      m.quaternion.setFromEuler(new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6));
      const v = out.clone().multiplyScalar((2 + Math.random() * 5) * Math.min(2, 1 / Math.max(Z, 0.5))); v.x += (Math.random() - 0.5) * 3; v.z += (Math.random() - 0.5) * 3; v.y = Math.min(v.y, 3) + 1.2 + Math.random() * 2.5;
      this.addGib(m, v, 4 + Math.random() * 12, { bleed: geo === K.liverGeo || mat === skin ? 1 : 0.5 });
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
