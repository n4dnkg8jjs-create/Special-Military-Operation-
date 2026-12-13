#!/usr/bin/env python3
# usage: python3 tools/dev/gunsdf.py <weapon.glb> <out.sdf> w   (w = winding-number inside test; p = parity, breaks on overlapping parts)
"""signed distance grid (mm, int8, + outside) of a weapon GLB's LOD0 meshes round the pistol grip, weapon frame.
grid: x -0.06..0.06, y -0.11..0.13, z -0.12..0.14 at 1 mm, order [z][y][x]. Inside = signed crossing count of +x rays > 0."""
import sys, json, struct, numpy as np
from scipy import ndimage
gun, out = sys.argv[1], sys.argv[2]; MODE = sys.argv[3] if len(sys.argv) > 3 else 'p'
b = open(gun, 'rb').read(); n = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + n]); B = b[20 + n + 8:]
def acc(i):
    a = j['accessors'][i]; bv = j['bufferViews'][a['bufferView']]; o = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
    dt = {5126: np.float32, 5123: np.uint16, 5125: np.uint32}[a['componentType']]; k = {'VEC3': 3, 'SCALAR': 1}[a['type']]
    st = bv.get('byteStride')
    if st and st != k * np.dtype(dt).itemsize:
        raw = np.frombuffer(B, np.uint8, a['count'] * st, o).reshape(-1, st)[:, :k * np.dtype(dt).itemsize].copy()
        return raw.view(dt).reshape(-1, k)
    return np.frombuffer(B, dt, a['count'] * k, o).reshape(-1, k)
# node world transforms (meshes may sit under nodes with transforms)
def mat(nd):
    M = np.eye(4)
    if 'matrix' in nd: return np.array(nd['matrix']).reshape(4, 4).T
    t = nd.get('translation', [0, 0, 0]); q = nd.get('rotation', [0, 0, 0, 1]); s = nd.get('scale', [1, 1, 1])
    x, y, z, w = q
    R = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
    M[:3, :3] = R * s; M[:3, 3] = t; return M
T = []
def walk(i, P):
    nd = j['nodes'][i]; M = P @ mat(nd)
    if 'mesh' in nd and 'LOD1' not in (nd.get('name') or '') and 'LOD1' not in (j['meshes'][nd['mesh']].get('name') or ''):
        for pr in j['meshes'][nd['mesh']]['primitives']:
            V = acc(pr['attributes']['POSITION']).astype(float); I = acc(pr['indices']).reshape(-1, 3).astype(int)
            V = V @ M[:3, :3].T + M[:3, 3]; T.append(V[I])
    for c in nd.get('children', []): walk(c, M)
for r in j['scenes'][0]['nodes']: walk(r, np.eye(4))
T = np.concatenate(T)
x0, y0, z0, h = -0.06, -0.11, -0.12, 0.001
nx, ny, nz = 121, 241, 261
ys = y0 + h * np.arange(ny); zs = z0 + h * np.arange(nz)
cross = [[[] for _ in range(ny)] for _ in range(nz)]
for A, Bq, C in T:
    nrm = np.cross(Bq - A, C - A)
    if abs(nrm[0]) < 1e-12: continue
    lo = np.minimum(np.minimum(A, Bq), C); hi = np.maximum(np.maximum(A, Bq), C)
    jy = np.arange(max(0, int(np.ceil((lo[1] - y0) / h))), min(ny, int(np.floor((hi[1] - y0) / h)) + 1))
    jz = np.arange(max(0, int(np.ceil((lo[2] - z0) / h))), min(nz, int(np.floor((hi[2] - z0) / h)) + 1))
    if not len(jy) or not len(jz): continue
    Y, Z = np.meshgrid(ys[jy], zs[jz], indexing='ij')
    # barycentric in yz
    d = (Bq[1] - A[1]) * (C[2] - A[2]) - (C[1] - A[1]) * (Bq[2] - A[2])
    if abs(d) < 1e-14: continue
    u = ((Y - A[1]) * (C[2] - A[2]) - (C[1] - A[1]) * (Z - A[2])) / d
    v = ((Bq[1] - A[1]) * (Z - A[2]) - (Y - A[1]) * (Bq[2] - A[2])) / d
    ok = (u >= 0) & (v >= 0) & (u + v <= 1)
    if not ok.any(): continue
    X = A[0] + u * (Bq[0] - A[0]) + v * (C[0] - A[0]); sg = 1 if nrm[0] > 0 else -1
    for a_, b_ in zip(*np.nonzero(ok)):
        cross[jz[b_]][jy[a_]].append((X[a_, b_], sg))
xs = x0 + h * np.arange(nx)
inside = np.zeros((nz, ny, nx), bool)
for kz in range(nz):
    for ky in range(ny):
        c = cross[kz][ky]
        if not c: continue
        c.sort(); w = np.zeros(nx); p = np.zeros(nx)
        for X, sg in c:
            w[xs > X] += -sg; p[xs > X] += 1
        inside[kz, ky] = (w > 0.5) if MODE == 'w' else (p % 2 == 1)
di = ndimage.distance_transform_edt(~inside) ; do = ndimage.distance_transform_edt(inside)
sdf = np.where(inside, -do + 0.5, di - 0.5)
q = np.clip(np.round(sdf), -60, 60).astype(np.int8)
open(out, 'wb').write(q.tobytes())
print('tris', len(T), 'inside voxels', inside.sum(), 'shape', q.shape)
