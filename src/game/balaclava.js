// balaclava v2 (owner: 'balaclavas could be better and not have sharp triangles on some edges'). The merged knit had no clean eye
// opening: the knit ended in spikes pointing into the opening and the face skin under it was trimmed in spikes pointing out. The
// knit is drawn with ONE atlas texel (a constant uv), so a fragment shader can tell knit from skin exactly: knit fragments inside a
// superellipse round the eyes are discarded = a smooth slot cut per pixel. The curve lies just outside every knit rim vertex, and
// tools/blender/soldiers/balaclava_rim.py moved the skin's rim out past it under the knit, so knit and skin both reach the curve.
// A slightly darker band along the edge reads as the hem.
import * as THREE from 'three';

// knit texel of each faction's atlas; slot centre height per merged preset (bind pose, m) - must match balaclava_rim.py
const KNIT = {
  soldier_ua: { uv: [0.5305, 0.9299], slots: { assault_combo_1: 1.6307, assault_combo_3: 1.6367 } },
  soldier_ru: { uv: [0.0571, 0.7534], slots: { assault_combo_0: 1.6367, assault_combo_2: 1.6012, assault_combo_3: 1.6367 } },
};
const PW = 2.6, A = 0.06, B = 0.025, ZMIN = 0.07, HEM = 0.003;

function slotMaterial(base, uv, slot) {
  const m = base.clone();
  const prev = base.onBeforeCompile, prevKey = base.customProgramCacheKey?.bind(base);
  m.onBeforeCompile = (sh, r) => {
    prev?.call(m, sh, r);
    sh.uniforms.balSlot = { value: new THREE.Vector4(slot, A, B, PW) };
    sh.uniforms.balUv = { value: new THREE.Vector2(uv[0], uv[1]) };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vBalP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBalP = position;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vBalP;\nuniform vec4 balSlot;\nuniform vec2 balUv;')
      .replace('#include <map_fragment>', `#include <map_fragment>
  {
    vec2 du = abs( vMapUv - balUv );
    if ( max( du.x, du.y ) < 2e-4 && vBalP.z > ${ZMIN.toFixed(3)} ) {
      float fs = pow( abs( vBalP.x ) / balSlot.y, balSlot.w ) + pow( abs( vBalP.y - balSlot.x ) / balSlot.z, balSlot.w );
      if ( fs < 1.0 ) discard;
      float edge = ( pow( fs, 1.0 / balSlot.w ) - 1.0 ) * balSlot.z;   /* ~ distance outside the slot (m) */
      diffuseColor.rgb *= mix( 0.72, 1.0, smoothstep( 0.0, ${HEM.toFixed(4)}, edge ) );
    }
  }`);
  };
  m.customProgramCacheKey = () => 'bal2' + (prev ? '|' + prevKey() : '');
  return m;
}

// once per soldier GLB, before it is cloned: the balaclava presets get their own material copy with the slot
export function balaclavaSlots(gltf, key) {
  const k = KNIT[key], scene = gltf?.scene;
  if (!k || !scene || scene.userData.balV2) return;
  scene.userData.balV2 = true;
  const mats = {};
  scene.traverse(o => {
    if (!o.isMesh || !o.material || Array.isArray(o.material)) return;
    let n = o; while (n && !/combo_\d+(_LOD1)?$/.test(n.name)) n = n.parent;
    const core = n?.name, slot = core && k.slots[core];   /* (LOD0 only: the LOD1 knit's coarse opening is left as it was) */
    if (slot === undefined || !o.material.map) return;
    o.material = mats[core] ??= slotMaterial(o.material, k.uv, slot);
  });
}
