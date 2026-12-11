import * as THREE from 'three';
// three.js keeps one compiled program per material. A material drawn by both an InstancedMesh and
// a plain Mesh (or instanced with and without per-instance colours, skinned and not) needs two
// shader variants, so three swaps programs back and forth: it rebuilds the program parameters for
// that material on every draw, every frame (getParameters / getProgramCacheKey showed up at ~20%
// of race-time CPU). Giving each variant its own material copy removes the churn. Copies share
// textures and uniforms' values at the time of the split; the materials split here are never
// changed after the world is built.

const variantOf = (o) =>
  (o.isInstancedMesh ? 'i' + (o.instanceColor ? 'c' : '') + (o.morphTexture ? 'm' : '') : 'm') + (o.isSkinnedMesh ? 's' : '') + (o.isBatchedMesh ? 'b' : '');

/** Splits materials shared across shader variants. Returns how many copies were made. */
export function splitMaterialVariants(root) {
  const users = new Map(); // material -> Map(variant -> [{object, index}])
  root.traverse((o) => {
    if (!o.material || !(o.isMesh || o.isInstancedMesh)) return;
    const v = variantOf(o);
    const list = Array.isArray(o.material) ? o.material : [o.material];
    list.forEach((m, index) => {
      if (!users.has(m)) users.set(m, new Map());
      const byV = users.get(m);
      if (!byV.has(v)) byV.set(v, []);
      byV.get(v).push({ o, index: Array.isArray(o.material) ? index : -1 });
    });
  });
  let copies = 0;
  for (const [m, byV] of users) {
    if (byV.size < 2) continue;
    // the most common variant keeps the original; every other variant gets one shared copy
    const variants = [...byV].sort((a, b) => b[1].length - a[1].length);
    for (const [, refs] of variants.slice(1)) {
      const copy = m.clone();
      copy.name = (m.name || m.type) + ' (variant)';
      // clone() does not carry shader patches
      copy.onBeforeCompile = m.onBeforeCompile;
      copy.customProgramCacheKey = m.customProgramCacheKey;
      copies++;
      for (const { o, index } of refs) {
        if (index < 0) o.material = copy;
        else o.material[index] = copy;
      }
    }
  }
  return copies;
}

// Shadows: three draws every shadow caster with one shared MeshDepthMaterial. When instanced and
// plain meshes both cast shadows, that one material flips between its instanced and plain program
// on every switch (thousands of program lookups a second). Shadow-casting InstancedMeshes get their
// own depth material instead, one per shader variant (three still copies map / alphaTest / side
// from the mesh's own material each draw, so those are part of the variant key).
const depthVariants = new Map();

/** Gives shadow-casting InstancedMeshes their own depth material. Returns how many were assigned. */
export function assignInstancedDepthMaterials(root) {
  let n = 0;
  root.traverse((o) => {
    if (!o.isInstancedMesh || !o.castShadow || o.customDepthMaterial || Array.isArray(o.material)) return;
    const m = o.material;
    // these cases already get a per-material depth copy inside three
    if ((m.alphaMap || m.map) && m.alphaTest > 0) return;
    if (m.displacementMap || m.alphaToCoverage || (m.clippingPlanes && m.clippingPlanes.length)) return;
    const key = `${o.instanceColor ? 'c' : ''}|${!!m.map}|${m.side}|${m.shadowSide}`;
    let d = depthVariants.get(key);
    if (!d) {
      d = new THREE.MeshDepthMaterial();
      d.name = 'instanced depth ' + key;
      depthVariants.set(key, d);
    }
    o.customDepthMaterial = d;
    n++;
  });
  return n;
}
