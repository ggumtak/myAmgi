import { build as bundle, type BuildOptions, type Loader, type Plugin } from 'esbuild';

// As in tests/today-study.mjs, resolve browser fixtures from their own imports.
// esbuild's default resolver cannot list all ancestors of a restricted worktree.
export async function build(options: BuildOptions & { write: false },
  transform?: (path: string, contents: string) => string) {
  const node = (id: string) => import(/* @vite-ignore */ id);
  const { createRequire } = await node('node:module');
  const { readFileSync } = await node('node:fs');
  const { resolve } = await node('node:path');
  const sources: Plugin = { name: 'browser-fixture', setup(builder) {
    builder.onResolve({ filter: /.*/ }, ({ path, importer, namespace, resolveDir }) => {
      if (/\.(css|webp|pack|png|svg)(\?|$)/.test(path) || path === 'fs') return { path: 'empty', namespace: 'fixture' };
      const from = namespace === 'fixture' ? importer : resolve(resolveDir, 'entry.tsx');
      const require = createRequire(from);
      for (const ext of ['', '.ts', '.tsx', '/index.ts', '/index.tsx']) {
        try { return { path: require.resolve(path + ext), namespace: 'fixture' }; } catch { /* next extension */ }
      }
      throw Error(path);
    });
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => {
      if (path === 'empty') return { contents: '' };
      const source = readFileSync(path, 'utf8');
      const contents = transform ? transform(path.replaceAll('\\', '/'), source) : source;
      return { contents, loader: /\.[cm]js$/.test(path) ? 'js' : path.split('.').at(-1) as Loader };
    });
  } };
  return bundle({ ...options, plugins: [...(options.plugins ?? []), sources] });
}
