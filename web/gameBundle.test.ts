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

it('allows only ProGame to pull in friends, including from lazy screens', async () => {
  const fixture = {
    '/src/main.ts': 'import("/src/game/ProGame.tsx"); import("/src/Study.tsx")',
    '/src/game/ProGame.tsx': 'import "/src/friends.ts"; window.pro = () => import("/src/game/world/View.tsx")',
    '/src/game/world/View.tsx': 'window.tab = () => import("/src/game/world/visual/Stage.ts")',
    '/src/game/world/visual/Stage.ts': 'import "/node_modules/three/index.js"; window.stage = true',
    '/node_modules/three/index.js': 'window.render = true',
    '/src/friends.ts': 'window.sample = true',
    '/src/Study.tsx': 'window.study = true',
  };
  await expect(bundle(fixture)).resolves.toBeDefined();
  await expect(bundle({ ...fixture, '/src/Study.tsx': 'import "/src/friends.ts"; window.study = true' }))
    .rejects.toThrow(/Shared Pro UI includes a game module/);
  for (const direct of ['/src/game/world/View.tsx','/src/game/world/visual/Stage.ts','/node_modules/three/index.js','/src/a.glb?url']) {
    const sample=direct in fixture ? fixture : {...fixture,[direct]:'window.model = true'};
    await expect(bundle({...sample,'/src/Study.tsx': `window.study = () => import("${direct}")`}))
      .rejects.toThrow(/Unexpected eager module|on demand/);
  }
  await expect(bundle({...fixture,'/src/game/world/View.tsx':'import "/src/game/world/visual/Stage.ts"'}))
    .rejects.toThrow(/on demand/);
});

it('rejects the test host in the production bundle', async () => {
  await expect(bundle({
    '/src/main.ts':'import "/proof/fixture.mjs"',
    '/proof/fixture.mjs':'window.data = true',
  })).rejects.toThrow(/Unexpected module/);
});
