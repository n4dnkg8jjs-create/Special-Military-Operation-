"""Fleck tone: the small pale MultiCam flecks on the uniforms toned down in the soldier atlases (soldier_atlas_*), uniform cloth only.
Owner: 'some clothing items have sharp triangles'. Under the game's sun + tone mapping the cream fleck shards of the generated
MultiCam (camo_tex.multicam CR) came out near white: hard-edged bright slivers that read as sharp triangles on the cloth. Real
MultiCam's light flecks are a muted cream only a little lighter than the tan ground. Each texel of the uniform cloth (rasterised
from the UVs of the combo triangles that are uniform cloth) that is much lighter than the cloth around it (local 9 px median) is
pulled 65 % back toward that surround, and the fleck edge is softened (1 px blur on the changed texels only).
Faces, helmets, kit, hands are not touched. Idempotent-ish (a second run changes little). Usage: python3 fleck_tone.py <glb> [...]"""
import os, sys, io, json, struct
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from camo_tex import accessor

CLOTH = ('mm14_camo', 'mm14_multicam_camo', 'emr_camo')


def load(path):
    d = open(path, 'rb').read(); jl = struct.unpack('<I', d[12:16])[0]; return json.loads(d[20:20 + jl]), d[20 + jl + 8:]


def main():
    for path in sys.argv[1:]:
        J, B = load(path); mats = [m['name'] for m in J['materials']]
        uni = set()
        for me in J['meshes']:
            if me['name'].startswith('body_'):
                for p in me['primitives']:
                    if mats[p['material']] in CLOTH: uni.update(map(tuple, np.round(accessor(J, B, p['attributes']['POSITION']), 4)))
        def image_of(mat):
            m = next(x for x in J['materials'] if x['name'] == mat); t = J['textures'][m['pbrMetallicRoughness']['baseColorTexture']['index']]
            return t.get('source', t.get('extensions', {}).get('EXT_texture_webp', {}).get('source'))
        new = {}
        for am in [m for m in mats if m.startswith('soldier_atlas')]:
            k = image_of(am); bv = J['bufferViews'][J['images'][k]['bufferView']]; o = bv.get('byteOffset', 0)
            img = np.asarray(Image.open(io.BytesIO(B[o:o + bv['byteLength']])).convert('RGB')).astype(float); H, W = img.shape[:2]
            mask = Image.new('L', (W, H), 0); dr = ImageDraw.Draw(mask)
            for me in J['meshes']:
                if '_combo' not in me['name'] and not me['name'].startswith('combo'): continue
                for p in me['primitives']:
                    if mats[p['material']] != am: continue
                    P = accessor(J, B, p['attributes']['POSITION']); uv = accessor(J, B, p['attributes']['TEXCOORD_0']); I = accessor(J, B, p['indices']).astype(int).reshape(-1, 3)
                    cl = np.array([tuple(r) in uni for r in np.round(P, 4)]); T = I[cl[I].all(1)]
                    for t in T: dr.polygon([(uv[i, 0] * W, uv[i, 1] * H) for i in t], fill=255)
            m = np.asarray(mask) > 0; m = ndi.binary_erosion(m, iterations=1)
            if not m.any(): continue
            lum = img @ [0.299, 0.587, 0.114]
            med = np.stack([ndi.median_filter(img[..., c], size=9) for c in range(3)], -1); lm = med @ [0.299, 0.587, 0.114]
            sat = img.max(-1) - img.min(-1)
            fl = m & (lum > lm + 22) & (lum > 120) & (sat < 70)
            fl = ndi.binary_dilation(fl, iterations=1) & m
            k2 = np.clip((lum - lm - 10) / 30, 0, 1)[..., None] * 0.65
            out = np.where(fl[..., None], img * (1 - k2) + med * k2, img)
            bl = np.stack([ndi.gaussian_filter(out[..., c], 0.8) for c in range(3)], -1)
            out = np.where(fl[..., None], bl, out)
            new[k] = out; print(f'  {am}: {int(fl.sum())} fleck texels toned ({fl.sum() / m.sum() * 100:.1f} % of the cloth)')
        data = {}
        for k, im in new.items():
            buf = io.BytesIO(); Image.fromarray(np.clip(im, 0, 255).astype(np.uint8)).save(buf, 'WEBP', quality=90, method=6); data[J['images'][k]['bufferView']] = buf.getvalue()
        out = bytearray()
        for k, bv in enumerate(J['bufferViews']):
            o = bv.get('byteOffset', 0); chunk = data.get(k, B[o:o + bv['byteLength']])
            while len(out) % 4: out += b'\0'
            bv['byteOffset'] = len(out); bv['byteLength'] = len(chunk); out += chunk
        while len(out) % 4: out += b'\0'
        J['buffers'][0]['byteLength'] = len(out)
        js = json.dumps(J, separators=(',', ':')).encode(); js += b' ' * ((4 - len(js) % 4) % 4)
        open(path, 'wb').write(b'glTF' + struct.pack('<II', 2, 12 + 8 + len(js) + 8 + len(out)) + struct.pack('<I', len(js)) + b'JSON' + js + struct.pack('<I', len(out)) + b'BIN\0' + bytes(out))
        print('written', path)


if __name__ == '__main__':
    main()
