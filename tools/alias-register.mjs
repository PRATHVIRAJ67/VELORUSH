// Node loader hook for tools that import client modules: resolves Vite's '@shared/...' alias.
//   node --import ./tools/alias-register.mjs <script>
import { register } from 'node:module';
register('data:text/javascript,' + encodeURIComponent(`
  const SHARED = ${JSON.stringify(new URL('../shared/', import.meta.url).href)};
  export async function resolve(spec, ctx, next) {
    return next(spec.startsWith('@shared/') ? SHARED + spec.slice(8) : spec, ctx);
  }`));
