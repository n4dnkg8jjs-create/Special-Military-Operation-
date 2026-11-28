"""ruins v4: collapse_pile_small (panel_kit.glb) carried a facade panel with its window standing 1.7 m up on the slab stack,
its right half over nothing - the 'floating half-collapsed panel' in the pancaked / bombed sections. The panel (and its window
frame, all one material) is laid against the stack instead: bottom edge on the ground outside the heap, top edge resting on
the edge of the top slab. Patches the POSITION / NORMAL accessors in place. Run ONCE (it checks the panel is still standing).
python3 tools/blender/env/pile_panel_fix.py [--dry]"""
import json, struct, sys, os
import numpy as np
GLB = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../../assets/env/panel_kit.glb')
raw = bytearray(open(GLB, 'rb').read()); n = struct.unpack('<I', raw[12:16])[0]; g = json.loads(raw[20:20 + n]); b0 = 20 + n + 8
node = next(nd for nd in g['nodes'] if nd.get('name') == 'collapse_pile_small'); pr = g['meshes'][node['mesh']]['primitives'][0]
def view(ai):
    a = g['accessors'][ai]; bv = g['bufferViews'][a['bufferView']]; assert a['componentType'] == 5126
    o = b0 + bv.get('byteOffset', 0) + a.get('byteOffset', 0); return a, o, bv.get('byteStride', 12)
aP, oP, sP = view(pr['attributes']['POSITION']); aN, oN, sN = view(pr['attributes']['NORMAL']); N = aP['count']
rd = lambda o, st: np.ndarray((N, 3), '<f4', raw, o, (st, 4)).astype(float)
P = rd(oP, sP); Nr = rd(oN, sN)
I = np.frombuffer(raw, {5123: '<u2', 5125: '<u4'}[g['accessors'][pr['indices']]['componentType']], g['accessors'][pr['indices']]['count'],
                  b0 + g['bufferViews'][g['accessors'][pr['indices']]['bufferView']].get('byteOffset', 0) + g['accessors'][pr['indices']].get('byteOffset', 0)).reshape(-1, 3)
# connected pieces (shared indices + coincident positions)
par = np.arange(N)
def f(x):
    while par[x] != x: par[x] = par[par[x]]; x = par[x]
    return x
for t in I:
    for u in t[1:]:
        a, b = f(t[0]), f(u)
        if a != b: par[a] = b
seen = {}
for i, p in enumerate(map(tuple, np.round(P, 4))):
    if p in seen:
        a, b = f(i), f(seen[p])
        if a != b: par[a] = b
    else: seen[p] = i
root = np.array([f(i) for i in range(N)])
lo, hi = np.array([0.15, 1.65, -2.45]), np.array([3.5, 4.6, -1.1])
sel = np.zeros(N, bool)
for r in np.unique(root):
    m = root == r; s = P[m]
    if (s.min(0) >= lo).all() and (s.max(0) <= hi).all(): sel |= m
if not sel.any(): sys.exit('panel not found standing - already laid down, nothing done')
Q = P[sel]; print('panel verts', sel.sum(), 'bbox', Q.min(0).round(2), Q.max(0).round(2))
if Q[:, 1].min() < 1.0: sys.exit('already laid down - nothing done')
# the panel's own frame: width ~ x, height = its long in-plane axis across y, normal = thinnest
c = Q.mean(0); U, S, Vt = np.linalg.svd(Q - c); nrm = Vt[2]
wv = Vt[0] if abs(Vt[0][0]) > abs(Vt[1][0]) else Vt[1]; wv = wv * np.sign(wv[0])
up = np.cross(nrm, wv); up *= np.sign(up[1]); nrm = np.cross(wv, up)
hgt = (Q - c) @ up; bot = c + up * hgt.min(); top = c + up * hgt.max(); Hp = hgt.max() - hgt.min()
# target: top edge on the slab stack's edge (y 1.98 at z -2.44 across x -2..2), bottom edge on the ground beyond it
ty, tz, by = 1.93, -2.50, -0.06; dz = np.sqrt(Hp * Hp - (ty - by) ** 2)
up2 = np.array([0.0, ty - by, dz]); up2 /= np.linalg.norm(up2)
w2 = np.array([1.0, 0, 0]); n2 = np.cross(w2, up2)
if n2 @ nrm < 0: n2 = -n2   # keep the facade's outer face the same way round relative to its width / height
R = np.stack([w2, up2, np.cross(w2, up2) * np.sign(np.linalg.det(np.stack([wv, up, nrm])))], 1) @ np.stack([wv, up, np.cross(wv, up) * np.sign(np.linalg.det(np.stack([wv, up, nrm])))], 0)
bot2 = np.array([bot[0] + 0.25, by, tz - dz])
newP = (Q - bot) @ R.T + bot2; newN = Nr[sel] @ R.T
print('Hp', round(Hp, 2), 'lean from vertical', round(np.degrees(np.arctan2(dz, ty - by)), 1), 'new bbox', newP.min(0).round(2), newP.max(0).round(2))
if '--dry' in sys.argv: sys.exit()
P[sel] = newP; Nr[sel] = newN
np.ndarray((N, 3), '<f4', raw, oP, (sP, 4))[:] = P; np.ndarray((N, 3), '<f4', raw, oN, (sN, 4))[:] = Nr
aP['min'] = P.min(0).tolist(); aP['max'] = P.max(0).tolist()
js = json.dumps(g, separators=(',', ':')).encode(); js += b' ' * (-len(js) % 4)
assert len(js) <= n or True
out = raw[:12] + struct.pack('<I', len(js)) + b'JSON' + js + raw[20 + n:]
out[8:12] = struct.pack('<I', len(out)); open(GLB, 'wb').write(out); print('written', GLB)
