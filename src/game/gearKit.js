// gear v8 (owner: 'the gear detail in Ukrainian soldiers needs to be better - the gear and accessories are just basic squares').
// The UA kit's pouches were bevelled boxes (96 vertices each). At load they are cut out of every merged LOD0 preset mesh
// (combo_N / assault_combo_N: triangles whose corners all sit on a pouch part's vertices) and replaced, in the same mesh and draw
// call, by built pouches of the same footprint: cloth bodies with rounded, slightly stuffed panels, flaps folded over the top
// and down the front, side-release buckles on webbing straps, PALS webbing rows on the big pouches, double AK mag pouches
// with the two magazines' floorplates standing out of an open top under a bungee retention cord with a pull tab, an admin
// pouch with a velcro loop panel and a zip. Textured from the preset's own atlas (MultiCam tile, coyote, black texels) and
// skinned with the weights of the nearest old pouch vertex, so they move exactly as the old boxes did. LOD1 is left as it was.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { magGeometry } from './magazine.js';

// atlas texels (soldier_atlas_ua): MultiCam gear tile [u0, v0, size], solids [u, v]
const TEX = { cam: [0.02, 0.02, 0.29], coyote: [0.05, 0.90], green: [0.16, 0.90], black: [0.5476, 0.9299], mag: [0.5271, 0.9299], red: [0.5408, 0.9368] };
const CAM_SCALE = 0.3;                      // atlas u per metre of cloth (= the old pouches' mapping)
const PARTS = ['pouches_front', 'pouches_side', 'pouches_assault', 'pouches_back'];
const key = (x, y, z) => `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`;

// ---------- pouch parts in the bind pose: welded connected components -> grouped pouches with a frame ----------
function components(geo) {
  const P = geo.attributes.position, n = P.count, id = new Map(), w = new Int32Array(n);
  for (let i = 0; i < n; i++) { const k = key(P.getX(i), P.getY(i), P.getZ(i)); if (!id.has(k)) id.set(k, id.size); w[i] = id.get(k); }
  const par = Array.from({ length: id.size }, (_, i) => i), f = a => { while (par[a] !== a) a = par[a] = par[par[a]]; return a; };
  const I = geo.index ? geo.index.array : Array.from({ length: n }, (_, i) => i);
  for (let t = 0; t < I.length; t += 3) { const a = f(w[I[t]]), b = f(w[I[t + 1]]), c = f(w[I[t + 2]]); par[b] = a; par[f(c)] = a; }
  const out = new Map();
  for (let i = 0; i < n; i++) { const r = f(w[i]); (out.get(r) || out.set(r, []).get(r)).push(new THREE.Vector3(P.getX(i), P.getY(i), P.getZ(i))); }
  return [...out.values()].filter(c => c.length >= 8);
}
function rectAngle(pts) {                      // min-area rectangle of the points in the x-z plane
  let best = null;
  for (let d = 0; d < 180; d++) {
    const a = d * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of pts) { const u = p.x * c + p.z * s, v = -p.x * s + p.z * c; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    if (!best || (u1 - u0) * (v1 - v0) < best.area - 1e-9) best = { area: (u1 - u0) * (v1 - v0), a };
  }
  return best.a;
}
function frameOf(pts) {
  const a = rectAngle(pts), u = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)), v = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
  const c = pts.reduce((s, p) => s.add(p), new THREE.Vector3()).multiplyScalar(1 / pts.length);
  const o = new THREE.Vector3(c.x, 0, c.z - 0.02).normalize();
  let ez = Math.abs(u.dot(o)) > Math.abs(v.dot(o)) ? u : v; if (ez.dot(o) < 0) ez = ez.clone().negate();
  const ey = new THREE.Vector3(0, 1, 0), ex = new THREE.Vector3().crossVectors(ey, ez);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const p of pts) { const x = p.dot(ex), z = p.dot(ez); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  const origin = ex.clone().multiplyScalar((x0 + x1) / 2).add(ez.clone().multiplyScalar(z0)); origin.y = y0;
  return { ex, ey, ez, origin, W: x1 - x0, H: y1 - y0, D: z1 - z0, a, c };
}
function pouchGroups(scene) {
  const groups = [];
  for (const part of PARTS) {
    const geos = []; scene.getObjectByName(part)?.traverse(o => { if (o.isMesh) geos.push(o); });
    if (!geos.length) continue;
    const cam = geos.find(o => /camo|multicam/i.test(o.material?.name || '')) || geos[0];
    const comps = components(cam.geometry).map(pts => ({ pts, f: frameOf(pts) }));
    // the flap pouches were built of three boxes (body, lid, front of the flap) with the same turn: one pouch
    const used = new Set(), mine = [];
    for (let i = 0; i < comps.length; i++) {
      if (used.has(i)) continue;
      const g = [comps[i]]; used.add(i);
      for (let j = i + 1; j < comps.length; j++) {
        if (used.has(j)) continue;
        const da = Math.abs(comps[i].f.a - comps[j].f.a), near = comps[i].f.c.distanceTo(comps[j].f.c) < 0.075;
        if (near && (da < 0.06 || Math.abs(da - Math.PI / 2) < 0.06)) { g.push(comps[j]); used.add(j); }
      }
      const pts = g.flatMap(c => c.pts), f = frameOf(pts);
      let type = 'flap';
      if (part === 'pouches_front') type = f.c.y > 1.3 ? 'admin' : 'mag2';
      else if (part === 'pouches_back') type = 'back';
      else if (g.length === 1 && f.W * f.D > 0.009) type = 'gp';
      const gr = { part, type, pts, f, keys: new Set(pts.map(p => key(p.x, p.y, p.z))) };
      groups.push(gr); mine.push(gr);
    }
    // the pouches' other pieces (magazines, buckles / elastic, the IFAK's red cross) go with the pouch they sit on; the rest
    // (tourniquet on the shoulder strap, drinking tube) stays
    for (const o of geos) {
      if (o === cam) continue;
      const red = /red/i.test(o.material?.name || '');
      for (const pts of components(o.geometry)) {
        const c = pts.reduce((s, p) => s.add(p), new THREE.Vector3()).multiplyScalar(1 / pts.length);
        const gr = mine.find(g => { const d = c.clone().sub(g.f.origin), x = d.dot(g.f.ex), z = d.dot(g.f.ez);
          return Math.abs(x) < g.f.W / 2 + 0.015 && d.y > -0.015 && d.y < g.f.H + 0.075 && z > -0.02 && z < g.f.D + 0.025; });
        if (!gr) continue;
        for (const p of pts) gr.keys.add(key(p.x, p.y, p.z));
        if (red) gr.ifak = true;
      }
    }
  }
  return groups;
}

// ---------- builders (pouch-local metres: x across, y up from the bottom, z out from the vest) ----------
class Kit {
  constructor(rnd) { this.parts = []; this.rnd = rnd; this.camOff = [TEX.cam[0] + rnd() * 0.12, TEX.cam[1] + rnd() * 0.12]; }
  // rounded box centred at (x, y, z), turned by (rx about x, deg); bulge = stuffed cloth on the front / side panels
  box(x, y, z, w, h, d, r, tex, { rx = 0, bulge = 0, ao = 1, seg = 2 } = {}) {
    r = Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4);
    const g = new RoundedBoxGeometry(w, h, d, seg, r); g.deleteAttribute('uv'); g.deleteAttribute('normal');
    const m = mergeVertices(g, 1e-6), P = m.attributes.position;
    if (bulge) for (let i = 0; i < P.count; i++) {
      const px = P.getX(i) / (w / 2), py = P.getY(i) / (h / 2), pz = P.getZ(i) / (d / 2);
      const k = Math.max(0, 1 - px * px) * Math.max(0, 1 - py * py);
      if (pz > 0.5) P.setZ(i, P.getZ(i) + bulge * k * (pz - 0.5) * 2);
      const ks = Math.max(0, 1 - pz * pz * 0.6) * Math.max(0, 1 - py * py);
      if (Math.abs(px) > 0.6) P.setX(i, P.getX(i) + Math.sign(px) * bulge * 0.5 * ks * (Math.abs(px) - 0.6) / 0.4);
    }
    m.computeVertexNormals();
    m.applyMatrix4(new THREE.Matrix4().makeRotationX(rx * Math.PI / 180).setPosition(x, y, z));
    this.parts.push({ g: m, tex, ao });
  }
  // the top of a real (mag v2) AK magazine standing lips-down in a pouch: floorplate centre at (x, y, z), its end of the body
  // leaning `lean` deg outward; only the part above cutY is kept (the rest is inside the pouch)
  magTop(x, y, z, cutY, lean = 3, turn = 0) {
    const g = magGeometry(0).clone(), L = 0.215, R = 0.34, a = 5 + L / R * 180 / Math.PI;
    g.applyMatrix4(new THREE.Matrix4().makeRotationZ(Math.PI));
    g.applyMatrix4(new THREE.Matrix4().makeRotationX((lean - a) * Math.PI / 180));
    if (turn) g.applyMatrix4(new THREE.Matrix4().makeRotationY(turn));   /* (turned: the broad side to the body) */
    const P = g.attributes.position; let my = -Infinity; for (let i = 0; i < P.count; i++) my = Math.max(my, P.getY(i));
    const c = new THREE.Vector3(); let n = 0;
    for (let i = 0; i < P.count; i++) if (P.getY(i) > my - 0.012) { c.x += P.getX(i); c.y += P.getY(i); c.z += P.getZ(i); n++; }
    c.multiplyScalar(1 / n); c.y = my;
    g.translate(x - c.x, y - c.y, z - c.z);
    const N = g.attributes.normal, keepP = [], keepN = [];
    for (let t = 0; t < P.count; t += 3) {
      if (Math.max(P.getY(t), P.getY(t + 1), P.getY(t + 2)) < cutY) continue;
      for (let j = t; j < t + 3; j++) { keepP.push(P.getX(j), P.getY(j), P.getZ(j)); keepN.push(N.getX(j), N.getY(j), N.getZ(j)); }
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.Float32BufferAttribute(keepP, 3)); out.setAttribute('normal', new THREE.Float32BufferAttribute(keepN, 3));
    this.parts.push({ g: mergeVertices(out, 1e-6), tex: 'mag', ao: 1 });
  }
  // a tube along a polyline (bungee cord)
  cord(pts, r, tex) {
    const curve = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p)));
    const g = new THREE.TubeGeometry(curve, 12, r, 4, false); g.deleteAttribute('uv');
    this.parts.push({ g, tex, ao: 0.9 });
  }
  buckle(x, y, z, s = 1) {                     // side-release buckle on a webbing strap (black, ribbed male end)
    this.box(x, y + 0.012 * s, z, 0.024 * s, 0.022 * s, 0.008, 0.003, 'black', { seg: 1 });
    this.box(x, y - 0.007 * s, z - 0.001, 0.02 * s, 0.018 * s, 0.006, 0.0025, 'black', { seg: 1 });
    for (const k of [-1, 1]) this.box(x + k * 0.0095 * s, y + 0.004 * s, z + 0.001, 0.003, 0.012 * s, 0.007, 0.001, 'black', { seg: 1 });
  }
  web(x, y, z, w, h, t = 0.0022, tex = 'coyote') { this.box(x, y, z, w, h, t, 0.0009, tex, { seg: 1 }); }
}

function magPouch(k, W, H, D) {
  const bh = H * 0.8;
  k.box(0, bh / 2, D / 2, W, bh, D, 0.008, 'cam', { bulge: 0.003 });
  k.web(0, bh * 0.62, D + 0.001, W - 0.004, 0.022);                                     // elastic band round the front
  k.box(0, bh * 0.62, D / 2, W + 0.002, 0.022, D + 0.002, 0.004, 'coyote', { seg: 1 });
  {
    // one AK magazine, lips down, its broad ribbed side against the carrier (the pouch is 75 x ~50 mm: a single mag pouch - v8
    // stood two mags edge-on, pointing out of the chest = 'mags are sideways'); the curved lower body and the floorplate stand
    // out of the open top
    const x = 0, top = bh + 0.026;
    k.magTop(x, top, D * 0.5, bh - 0.014, 3, Math.PI / 2);
    // bungee over the floorplate, front to back, and the pull tab hanging at the front
    const zc = D * 0.5;
    k.cord([[x, top + 0.0012, zc - 0.031], [x, top + 0.0019, zc], [x, top + 0.0012, zc + 0.028], [x, top - 0.011, zc + 0.038], [x, bh - 0.004, D + 0.004]], 0.0017, 'black');
    k.box(x, bh - 0.02, D + 0.006, 0.014, 0.024, 0.004, 0.0015, 'coyote', { seg: 1 });
  }
}
function flapPouch(k, W, H, D, { pals = false, buckle = true } = {}) {
  const bh = H * 0.9;
  k.box(0, bh / 2, D / 2, W, bh, D, Math.min(0.012, W * 0.14), 'cam', { bulge: Math.min(0.006, W * 0.05), ao: 1 });
  // flap: lid over the top and its fold down the front
  const fh = Math.min(H * 0.42, 0.07);
  k.box(0, bh + 0.003, D / 2 + 0.001, W + 0.006, 0.008, D + 0.006, 0.0035, 'cam', { seg: 1 });
  k.box(0, bh + 0.006 - fh / 2, D + 0.0045, W + 0.006, fh, 0.006, 0.0028, 'cam', { seg: 2, bulge: 0.0015 });
  if (pals) for (const yy of [0.18, 0.42]) if (yy * H + 0.013 < bh - fh) k.web(0, yy * H, D + 0.002 + Math.min(0.006, W * 0.05), W - 0.01, 0.025);
  if (buckle && W > 0.055) {
    k.web(0, bh - fh * 0.55, D + 0.0085, 0.02, fh * 0.9);
    k.buckle(0, bh - fh - 0.002, D + 0.011, 0.9);
    k.web(0, bh - fh - 0.024, D + 0.003, 0.02, 0.024);
  } else k.box(0, bh - fh + 0.008, D + 0.008, 0.026, 0.018, 0.003, 0.0012, 'coyote', { seg: 1 });   // velcro pull tab
}
function redCross(k, W, H, D) {               // IFAK: red cross patch on the front below the flap
  const y = H * 0.32, z = D + Math.min(0.006, W * 0.05) + 0.0015;
  k.box(0, y, z, 0.034, 0.011, 0.0018, 0.0006, 'red', { seg: 1 }); k.box(0, y, z, 0.011, 0.034, 0.0018, 0.0006, 'red', { seg: 1 });
}
function adminPouch(k, W, H, D) {
  k.box(0, H * 0.45, D / 2, W, H * 0.9, D, 0.009, 'cam', { bulge: 0.003 });
  const fh = H * 0.62;
  k.box(0, H * 0.9 + 0.002, D / 2 + 0.001, W + 0.004, 0.007, D + 0.004, 0.003, 'cam', { seg: 1 });
  k.box(0, H * 0.9 + 0.005 - fh / 2, D + 0.004, W + 0.004, fh, 0.006, 0.0026, 'cam', { seg: 2, bulge: 0.0012 });
  k.box(0, H * 0.9 - fh * 0.48, D + 0.0075, W * 0.5, fh * 0.62, 0.0022, 0.001, 'coyote', { seg: 1 });   // velcro loop panel (patches)
  k.box(0, H * 0.12, D + 0.0012, W - 0.02, 0.004, 0.002, 0.0008, 'black', { seg: 1 });                // zip across the lower front
  k.box(W * 0.3, H * 0.12, D + 0.003, 0.008, 0.014, 0.003, 0.001, 'black', { seg: 1 });               // zip puller
}

function buildGroup(gr, rnd) {
  const { W, H, D } = gr.f, k = new Kit(rnd), inset = 0.003;
  if (gr.type === 'mag2') magPouch(k, W, H, D);
  else if (gr.type === 'admin') adminPouch(k, W, H, D);
  else if (gr.type === 'back') flapPouch(k, W, H, D, { pals: true });
  else if (gr.type === 'gp') { flapPouch(k, W, H, D, { pals: !gr.ifak }); if (gr.ifak) redCross(k, W, H, D); }
  else flapPouch(k, W, H, D);
  // to the bind pose; uv / ao per vertex
  const { ex, ey, ez, origin } = gr.f;
  const M = new THREE.Matrix4().makeBasis(ex, ey, ez).setPosition(origin.clone().addScaledVector(ez, -inset));
  const out = [];
  for (const p of k.parts) {
    const g = p.g.index ? p.g : mergeVertices(p.g, 1e-6), P = g.attributes.position, N = g.attributes.normal, n = P.count;
    const uv = new Float32Array(n * 2), col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const x = P.getX(i), y = P.getY(i), z = P.getZ(i), nx = Math.abs(N.getX(i)), ny = Math.abs(N.getY(i)), nz = Math.abs(N.getZ(i));
      if (p.tex === 'cam') {
        const [a, b] = nz >= nx && nz >= ny ? [x, y] : nx >= ny ? [z, y] : [x, z];
        uv[i * 2] = k.camOff[0] + 0.08 + a * CAM_SCALE; uv[i * 2 + 1] = k.camOff[1] + 0.08 - b * CAM_SCALE;
      } else { uv[i * 2] = TEX[p.tex][0]; uv[i * 2 + 1] = TEX[p.tex][1]; }
      // baked shading: darker toward the bottom / the vest, under the flap edge
      const ao = p.ao * (0.62 + 0.38 * THREE.MathUtils.smoothstep(y, -0.01, H * 0.45)) * (0.7 + 0.3 * THREE.MathUtils.smoothstep(z, 0, 0.012));
      col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = Math.min(1, ao);
    }
    g.applyMatrix4(M);
    out.push({ P: g.attributes.position.array, N: g.attributes.normal.array, uv, col, I: g.index.array });
  }
  return out;
}

// ---------- splice into the merged preset meshes ----------
function splice(mesh, groups, rnd) {
  const g = mesh.geometry, P = g.attributes.position, n0 = P.count;
  const all = new Set(); for (const gr of groups) for (const kk of gr.keys) all.add(kk);
  const on = new Uint8Array(n0);
  const K = new Array(n0); for (let i = 0; i < n0; i++) { K[i] = key(P.getX(i), P.getY(i), P.getZ(i)); on[i] = all.has(K[i]) ? 1 : 0; }
  const I = g.index.array, keep = [];
  let cut = 0;
  for (let t = 0; t < I.length; t += 3) { if (on[I[t]] && on[I[t + 1]] && on[I[t + 2]]) { cut++; continue; } keep.push(I[t], I[t + 1], I[t + 2]); }
  if (!cut) return false;
  // which pouches this preset wears: a group counts when most of its vertices are in the mesh
  const have = new Set(); for (let i = 0; i < n0; i++) if (on[i]) have.add(K[i]);
  const worn = groups.filter(gr => { let c = 0; for (const kk of gr.keys) if (have.has(kk)) c++; return c > gr.keys.size * 0.8; });
  // skin weight donors: this pouch's own old vertices in this mesh
  const built = worn.flatMap(gr => { const src = []; for (let i = 0; i < n0; i++) if (on[i] && gr.keys.has(K[i])) src.push(i);
    return (gr.built ??= buildGroup(gr, rnd)).map(b => ({ ...b, src })); });   /* (built once, shared by every preset) */
  const add = built.reduce((s, b) => s + b.P.length / 3, 0), n1 = n0 + add;
  const attrs = {};
  for (const [name, a] of Object.entries(g.attributes)) {
    const arr = new Float32Array(n1 * a.itemSize);
    for (let i = 0; i < n0; i++) for (let c = 0; c < a.itemSize; c++) arr[i * a.itemSize + c] = a.getComponent(i, c);
    attrs[name] = { arr, s: a.itemSize, a };
  }
  let v = n0; const tmp = new THREE.Vector3(), idx = keep.slice();
  for (const b of built) {
    const m = b.P.length / 3, base = v, src = b.src;
    for (let k = 0; k < b.I.length; k++) idx.push(base + b.I[k]);
    for (let i = 0; i < m; i++, v++) {
      tmp.set(b.P[i * 3], b.P[i * 3 + 1], b.P[i * 3 + 2]);
      let best = src[0], bd = Infinity;
      for (const j of src) { const d = (P.getX(j) - tmp.x) ** 2 + (P.getY(j) - tmp.y) ** 2 + (P.getZ(j) - tmp.z) ** 2; if (d < bd) { bd = d; best = j; } }
      for (const [name, A] of Object.entries(attrs)) {
        const o = v * A.s;
        if (name === 'position') A.arr.set([tmp.x, tmp.y, tmp.z], o);
        else if (name === 'normal') A.arr.set([b.N[i * 3], b.N[i * 3 + 1], b.N[i * 3 + 2]], o);
        else if (name === 'uv') A.arr.set([b.uv[i * 2], b.uv[i * 2 + 1]], o);
        else if (name === 'color') { for (let c = 0; c < A.s; c++) A.arr[o + c] = c < 3 ? b.col[i * 3 + c] : 1; }
        else for (let c = 0; c < A.s; c++) A.arr[o + c] = A.arr[best * A.s + c];
      }
    }
  }
  const ng = new THREE.BufferGeometry();
  for (const [name, A] of Object.entries(attrs)) {
    let arr = A.arr;
    if (name === 'skinIndex') arr = Uint16Array.from(A.arr);
    ng.setAttribute(name, new THREE.BufferAttribute(arr, A.s));
  }
  ng.setIndex(n1 > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
  ng.boundingSphere = g.boundingSphere?.clone() || null; ng.boundingBox = g.boundingBox?.clone() || null;
  ng.userData = { ...g.userData, gearV8: true, gearAdd: add, gearCut: cut, n0 };
  mesh.geometry = ng;
  return worn.length;
}

// once per UA soldier GLB, before it is cloned
export function rebuildGear(gltf) {
  const scene = gltf?.scene;
  if (!scene || scene.userData.gearV8 || globalThis.__noGearV8) return;   /* (__noGearV8: dev pages compare the old kit) */
  scene.userData.gearV8 = true;
  const t0 = performance.now(), groups = pouchGroups(scene);
  if (!groups.length) return;
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  scene.traverse(o => {
    if (!o.isSkinnedMesh) return;
    let n = o; while (n && !/^(assault_)?combo_\d+$/.test(n.name)) n = n.parent;
    if (n && o.geometry.index && !o.geometry.userData.gearV8) splice(o, groups, rnd);
  });
  scene.userData.gearV8ms = Math.round(performance.now() - t0); scene.userData.gearDims = groups.map(g => [g.type, +g.f.W.toFixed(3), +g.f.H.toFixed(3), +g.f.D.toFixed(3), +g.f.c.y.toFixed(2)]);
}
