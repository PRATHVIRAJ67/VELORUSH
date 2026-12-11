// Times the terrain height grids for every map and prints a checksum of the heights, so a speed-up
// can be checked to give exactly the same ground. Run from the repo root:
//   node --import ./tools/alias-register.mjs tools/terrain-bench.mjs
import { TRACK_IDS, getTrack } from '../shared/tracks.js';
import { Terrain } from '../client/src/world/Terrain.js';

const sum = (a) => {
  let h = 0;
  for (let i = 0; i < a.length; i++) h = (h * 31 + Math.round(a[i] * 1000)) % 2147483647;
  return h;
};
let total = 0;
for (const id of TRACK_IDS) {
  const track = getTrack(id);
  const t0 = performance.now();
  const terrain = new Terrain(track);
  const inner = terrain._buildGrid(terrain.INNER, true);
  const outer = terrain._buildGrid(terrain.OUTER, false);
  const ms = performance.now() - t0;
  total += ms;
  console.log(`${id.padEnd(9)} ${String(Math.round(ms)).padStart(5)} ms  inner ${inner.n}² outer ${outer.n}²  coarse ${terrain.coarse.length}  heights ${sum(inner.heights)}/${sum(outer.heights)} dist ${sum(inner.dists)} flags ${sum(inner.flags)}`);
}
console.log('total', Math.round(total), 'ms');
