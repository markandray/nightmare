// Installed node_modules cannot rely on Node's native TypeScript loader.
import { stripTypeScriptTypes } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
mkdirSync('dist', { recursive: true });
for (const name of ['checkout', 'checkout-ci', 'durability', 'lab', 'discovery',
  'experiment', 'recovery', 'mooncart', 'mooncart-stock', 'mooncart-recovery']) {
  const source = readFileSync('src/' + name + '.ts', 'utf8');
  const js = stripTypeScriptTypes(source).replaceAll(/from '(\.\/[^']+)\.ts'/g, "from '$1.js'");
  writeFileSync('dist/' + name + '.js', js, { mode: name === 'checkout' ? 0o755 : 0o644 });
}
