// Node will not load TypeScript from node_modules, so the package ships JavaScript.
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist');
for (const name of ['cli', 'engine', 'index', 'report', 'sequence']) {
  const code = stripTypeScriptTypes(readFileSync(`src/${name}.ts`, 'utf8')).replaceAll(/from '(\.\/\w+)\.ts'/g, "from '$1.js'");
  writeFileSync(`dist/${name}.js`, code, { mode: name === 'cli' ? 0o755 : 0o644 });
}
// types.ts holds only type declarations, so it is already a valid declaration file.
copyFileSync('src/types.ts', 'dist/types.d.ts');
copyFileSync('scripts/index.d.ts', 'dist/index.d.ts');
