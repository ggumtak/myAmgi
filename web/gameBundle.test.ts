import { build } from 'vite';
import { expect, it } from 'vitest';
import config from './vite.config';

// Exercise the actual Rollup guard with small in-memory entry points, without writing dist/.
async function bundle(mode: 'comet' | 'production', modules: Record<string, string>) {
  const options = await config({ mode, command: 'build' });
  return build({
    ...options, mode, configFile: false, logLevel: 'silent', publicDir: false,
    plugins: [...(options.plugins ?? []), {
      name: 'test-imports', enforce: 'pre',
      resolveId: id => id in modules ? id : null,
      load: id => modules[id],
    }],
    build: { write: false, rollupOptions: { input: '/src/main.ts' } },
  });
}

it.each(['friends.ts', 'FriendAlbum.tsx', 'friendAlbum.css', 'FriendRewards.tsx', 'FriendArt.tsx'])(
  'rejects %s even when bundled into an unrelated Comet entry', async file => {
    const path = '/src/components/study/' + file;
    await expect(bundle('comet', {
      '/src/main.ts': `import '${path}'`,
      [path]: file.endsWith('.css') ? '.sample { color: red }' : 'window.sample = true',
    })).rejects.toThrow(/Comet includes a game module/);
  }
);

it.each(['"amgi-wardrobe"', '"bunny-wear-hat.webp"', '"2번째 만남"', 'game.answered()'])(
  'rejects inline game content %s in Comet', async expression => {
    await expect(bundle('comet', { '/src/main.ts': 'window.sample = ' + expression }))
      .rejects.toThrow(/Game content in Comet/);
  }
);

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
  await expect(bundle('production', fixture)).resolves.toBeDefined();
  await expect(bundle('production', { ...fixture, '/src/Study.tsx': 'import "/src/friends.ts"; window.study = true' }))
    .rejects.toThrow(/Shared Pro UI includes a game module/);
  for (const direct of ['/src/game/world/View.tsx','/src/game/world/visual/Stage.ts','/node_modules/three/index.js','/src/a.glb?url']) {
    const sample=direct in fixture ? fixture : {...fixture,[direct]:'window.model = true'};
    await expect(bundle('production', {...sample,'/src/Study.tsx': `window.study = () => import("${direct}")`}))
      .rejects.toThrow(/Unexpected eager module|on demand/);
  }
  await expect(bundle('production',{...fixture,'/src/game/world/View.tsx':'import "/src/game/world/visual/Stage.ts"'}))
    .rejects.toThrow(/on demand/);
});

it.each(['/src/game/world/View.tsx','/node_modules/three/src/Three.js','/src/a.glb?url','/src/components/study/settlement.ts'])(
  'rejects a lazy import of %s in Comet',async path=>{
    await expect(bundle('comet',{'/src/main.ts':`window.load = () => import("${path}")`,[path]:'window.test = 1'}))
      .rejects.toThrow(/game module|Unexpected module/);
  }
);

it.each(['comet','production'] as const)('rejects the test host in %s', async mode=>{
  await expect(bundle(mode,{
    '/src/main.ts':'import "/proof/fixture.mjs"',
    '/proof/fixture.mjs':'window.data = true',
  })).rejects.toThrow(/Unexpected module/);
});
