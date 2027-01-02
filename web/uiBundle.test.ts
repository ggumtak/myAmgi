import { build } from 'vite';
import { expect, it } from 'vitest';
import config from './vite.config';

// Exercise the actual Rollup guard with small in-memory entry points, without writing dist/.
async function bundle(modules: Record<string, string>) {
  return build({
    ...config, configFile: false, logLevel: 'silent', publicDir: false,
    plugins: [...(config.plugins ?? []), {
      name: 'test-imports', enforce: 'pre',
      resolveId: id => id in modules ? id : null,
      load: id => modules[id],
    }],
    build: { write: false, rollupOptions: { input: '/src/main.ts' } },
  });
}

it('keeps the deck list independent of the lazy JLPT plan', async () => {
  const modules = { '/src/jlpt/plan.ts': 'window.plan = true' };
  await expect(bundle({ ...modules, '/src/main.ts': 'window.load = () => import("/src/jlpt/plan.ts")' }))
    .resolves.toBeDefined();
  await expect(bundle({ ...modules, '/src/main.ts': 'import "/src/jlpt/plan.ts"' }))
    .rejects.toThrow(/JLPT planning must load after the deck list/);
});

it('rejects the test host in the production bundle', async () => {
  await expect(bundle({
    '/src/main.ts':'import "/proof/fixture.mjs"',
    '/proof/fixture.mjs':'window.data = true',
  })).rejects.toThrow(/Unexpected module/);
});
