import * as THREE from 'three';

// mag v2: the AK magazines are rebuilt at load as a clean swept arc. The shipped 'magazine' meshes were lumpy (front-to-back depth
// wobbling 72-85 mm down the body, a kinked curve) in a bright bakelite orange. Real AK-74 30-rounders are ~70 mm deep, ~30-35 mm
// wide and ~205 mm tall, a constant-depth body curving forward on one arc, ribbed side panels, a floorplate perpendicular to the
// curve, a front locking lug and a rear catch lug at the top. Same node (the reload clips / magTick move the 'magazine' node),
// same placement: the arc is fitted to the shipped mesh's top (inside the magazine well) and length.
// Arc in the weapon's (z, y) plane: centre forward of the magazine; the REAR edge (convex) at radius R, the front at R - D.
const MAG = { top: 0.056, zr: 0.063, D: 0.07, W: 0.03, R: 0.34, a0: 5 * Math.PI / 180, len: 0.215, bev: 0.004 };   // (a0: forward lean where it leaves the well)
const COLORS = {
  ak74m: { color: 0x3b1f1c, rough: 0.5 },            // 'plum' polymer (6L23-era), dark red-brown
  ak74m_optic: { color: 0x1d1c1b, rough: 0.55 },     // black polymer
  ak12: { color: 0x1a1a19, rough: 0.6 },             // black polymer
};

// frame at arc length s from the top of the rear edge: point on the rear edge, unit tangent (down the body) and unit inward
// normal (rear -> front)
function frame(s, out) {
  const { top, zr, R, a0 } = MAG, cz = zr + R * Math.cos(a0), cy = top + R * Math.sin(a0);
  const a = a0 + s / R;                                // 0 = straight down, growing forward
  out.p.set(0, cy - R * Math.sin(a), cz - R * Math.cos(a)); out.t.set(0, -Math.cos(a), Math.sin(a)); out.n.set(0, Math.sin(a), Math.cos(a));
  return out;
}

// cross-section: rounded rectangle in (depth d from the rear edge along n, x), going rear -> his left side -> front -> right side,
// with raised rib panels on both sides (rib = height, 0 = none)
function section(seg, rib) {
  const { D, W, bev } = MAG, h = W / 2, pts = [];
  const C = [[bev, h - bev, Math.PI], [D - bev, h - bev, Math.PI / 2], [D - bev, -h + bev, 0], [bev, -h + bev, -Math.PI / 2]];
  for (let c = 0; c < 4; c++) {
    const [cd, cx, a0] = C[c];
    for (let k = 0; k <= seg; k++) { const a = a0 - (k / seg) * Math.PI / 2; pts.push([cd + bev * Math.cos(a), cx + bev * Math.sin(a)]); }
    if (rib && c === 0) pts.push([D * 0.18, h], [D * 0.2, h + rib], [D * 0.8, h + rib], [D * 0.82, h]);
    if (rib && c === 2) pts.push([D * 0.82, -h], [D * 0.8, -h - rib], [D * 0.2, -h - rib], [D * 0.18, -h]);
  }
  return pts;
}

function sweep(pos, idx, s0, s1, n, secFn, dOff = 0) {
  const f = { p: new THREE.Vector3(), t: new THREE.Vector3(), n: new THREE.Vector3() };
  const base = pos.length / 3, m = secFn(0).length;
  for (let i = 0; i <= n; i++) {
    frame(s0 + (s1 - s0) * i / n, f);
    for (const [d, x] of secFn(i / n)) pos.push(x, f.p.y + f.n.y * (d + dOff), f.p.z + f.n.z * (d + dOff));
  }
  for (let i = 0; i < n; i++) for (let k = 0; k < m; k++) {
    const a = base + i * m + k, b = base + i * m + (k + 1) % m, c = a + m, d = b + m;
    idx.push(a, c, b, b, c, d);
  }
  return { first: base, last: base + n * m, m };
}
function cap(pos, idx, ring, m, flip) {   // fan cap on a ring
  const c = pos.length / 3; let x = 0, y = 0, z = 0;
  for (let k = 0; k < m; k++) { x += pos[(ring + k) * 3]; y += pos[(ring + k) * 3 + 1]; z += pos[(ring + k) * 3 + 2]; }
  pos.push(x / m, y / m, z / m);
  for (let k = 0; k < m; k++) { const a = ring + k, b = ring + (k + 1) % m; if (flip) idx.push(c, b, a); else idx.push(c, a, b); }
}
// a box in the arc frame at arc length s: depth range [d0, d1], x half width hx, length along the tangent [t0, t1]
function box(pos, idx, s, d0, d1, hx, t0, t1) {
  const f = frame(s, { p: new THREE.Vector3(), t: new THREE.Vector3(), n: new THREE.Vector3() }), b = pos.length / 3;
  for (const t of [t0, t1]) for (const d of [d0, d1]) for (const x of [-hx, hx]) pos.push(x, f.p.y + f.n.y * d + f.t.y * t, f.p.z + f.n.z * d + f.t.z * t);
  const F = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]];
  for (const [a, c, d, e] of F) idx.push(b + a, b + c, b + d, b + a, b + d, b + e);
}

export function magGeometry(lod = 0) {
  const pos = [], idx = [], L = MAG.len, seg = lod ? 1 : 3, n = lod ? 8 : 40;
  // body: one sweep, the side rib panels rising over 8 % of the length after the well and falling before the floorplate
  const rib = lod ? 0 : 0.0012, ramp = u => Math.min(1, Math.max(0, (u - 0.12) / 0.08), Math.max(0, (0.92 - u) / 0.08));
  const body = sweep(pos, idx, 0, L, n, u => section(seg, rib ? Math.max(1e-5, rib * ramp(u)) : 0));
  cap(pos, idx, body.first, body.m, true); cap(pos, idx, body.last, body.m, false);
  // floorplate: a lip 3 mm proud all round, 7 mm thick, perpendicular to the curve at the bottom
  box(pos, idx, L, -0.003, MAG.D + 0.003, MAG.W / 2 + 0.002, -0.007, 0.0015);
  if (!lod) {
    box(pos, idx, 0.004, MAG.D - 0.002, MAG.D + 0.006, 0.006, -0.002, 0.016);   // front locking lug
    box(pos, idx, 0.012, -0.007, 0.002, 0.007, 0, 0.01);                        // rear catch lug
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  const ni = g.toNonIndexed(); ni.computeVertexNormals();
  // smooth the swept body but keep hard box edges: merge by position with an angle threshold
  return smoothByAngle(ni, 40);
}

function smoothByAngle(g, deg) {
  const P = g.attributes.position, N = g.attributes.normal, cos = Math.cos(deg * Math.PI / 180), map = new Map(), key = i => `${P.getX(i).toFixed(5)},${P.getY(i).toFixed(5)},${P.getZ(i).toFixed(5)}`;
  for (let i = 0; i < P.count; i++) { const k = key(i); (map.get(k) || map.set(k, []).get(k)).push(i); }
  const out = new Float32Array(N.count * 3), a = new THREE.Vector3(), b = new THREE.Vector3(), s = new THREE.Vector3();
  for (const list of map.values()) for (const i of list) {
    a.fromBufferAttribute(N, i); s.set(0, 0, 0);
    for (const j of list) { b.fromBufferAttribute(N, j); if (a.dot(b) >= cos) s.add(b); }
    s.normalize(); out.set([s.x, s.y, s.z], i * 3);
  }
  g.setAttribute('normal', new THREE.BufferAttribute(out, 3));
  return g;
}

// replace the magazine meshes of a weapon GLB scene (once per asset, before it is cloned)
export function rebuildMags(scene, key) {
  if (!scene || scene.userData.magV2 || !COLORS[key]) return;
  scene.userData.magV2 = true;
  const c = COLORS[key];
  const mat = new THREE.MeshStandardMaterial({ color: c.color, roughness: c.rough, metalness: 0.05, name: 'mag_v2' });
  scene.traverse(o => {
    if (!o.isMesh) return;
    if (o.name === 'magazine') { o.geometry = magGeometry(0); o.material = mat; }
    else if (o.name === 'magazine_LOD1') { o.geometry = magGeometry(1); o.material = mat; }
  });
}
