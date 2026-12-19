import { readFileSync, existsSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Runtime imports (not `import type`) reachable from `entry`, with the chain that reached each. */
function runtimeImportChains(entry: string) {
  const chains = new Map<string, string[]>();
  const visit = (file: string, chain: string[]) => {
    if (chains.has(file)) return;
    chains.set(file, chain);
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(/^import\s+(?!type\b)[^'"]*['"]([^'"]+)['"]/gm)) {
      const specifier = match[1]!;
      if (!specifier.startsWith('.')) {
        chains.set(specifier, [...chain, file]);
        continue;
      }
      const target = resolve(dirname(file), specifier);
      const path = existsSync(`${target}.ts`) ? `${target}.ts` : target;
      if (path.endsWith('.ts')) visit(path, [...chain, file]);
    }
  };
  visit(resolve(entry), []);
  return chains;
}

describe('module layering', () => {
  // README: world and rules modules use no Pixi or browser APIs.
  it.each(['src/game/gameController.ts', 'src/game/battleScene.ts'])(
    '%s never loads pixi.js at runtime',
    (entry) => {
      const chain = runtimeImportChains(entry).get('pixi.js');
      expect(chain?.map((file) => relative(process.cwd(), file))).toBeUndefined();
    }
  );
});
