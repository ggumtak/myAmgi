import { defineConfig, type Plugin } from 'vitest/config';
import react from '@vitejs/plugin-react';

const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
const basePath = env?.VITE_BASE_PATH || './';

// Include the whole game directory and every friend module and stylesheet in study/.
const gameModule = /\/src\/(?:.*\/)?(?:game\/|(?:ProGame|studyGame|settlement|HatchFriends|friend[^/]*|StudyBuddy|hatching|figures|streak|soundEffects)\.)/i;
// Also catch copied markup, text and requests before packaging with tools/ui_bundles.py.
const friendContent = [
  /amgi-(album|wardrobe|meeting-reward|new-look|home-pick|look-actions|book-marks|dressed)/,
  /-wear-(ribbon|scarf|hat|cape|wings)|\.answered\(\)/,
  /ProGame|동물키우기|새김콩|창가 책방|책 보내기|wr-scene|with-friends|#\/animals|room\.wallet|__THREE__|MeshoptDecoder|EXT_meshopt_compression|\.glb\b/,
  /모은 알|번째 만남|왕관 모습|드묾|아기용|레서판다/,
];

// Build 64 and earlier use the same OTA names on both editions. They need the APK split first.
function uiBundle(comet: boolean): Plugin {
  let root = '.';
  return {
    name: 'myamgi-ui-bundle',
    apply: 'build',
    configResolved(config) {
      root = config.root;
    },
    async generateBundle(_, bundle) {
      const nodeImport = (specifier: string) => import(/* @vite-ignore */ specifier);
      const { readFileSync } = (await nodeImport('node:fs')) as {
        readFileSync(path: string): Uint8Array;
        readFileSync(path: string, encoding: string): string;
      };
      const file = root + '/min-native-build.json';
      const { minBuild } = JSON.parse(readFileSync(file, 'utf8'));
      if (!Number.isInteger(minBuild) || minBuild < 0) {
        throw new Error(`${file}: "minBuild" must be a non-negative integer`);
      }
      const version = `2.0.${env?.BUILD_NUMBER || '1'}`;
      this.emitFile({
        type: 'asset', fileName: 'ui-version.json',
        source: JSON.stringify({ version, minBuild, flavor: comet ? 'comet' : 'pro' }) + '\n',
      });
      const chunks = Object.values(bundle).filter(chunk => chunk.type === 'chunk');
      const entryFor = (suffix: string) => chunks.find(c => c.isDynamicEntry &&
        c.moduleIds.some(id => id.replaceAll('\\', '/').endsWith(suffix)));
      const entry = entryFor('/src/game/ProGame.tsx');
      const tab = entryFor('/src/game/world/View.tsx');
      const stage = entryFor('/src/game/world/visual/Stage.ts');
      const model = /\.(?:glb|gltf)(?:\?|$)/i;
      const renderer = /\/node_modules\/three\//;
      const world = /\/src\/game\/world\//;
      for (const file of Object.values(bundle)) {
        if (/(^|\/)proof(?:[.\/-]|$)/i.test(file.fileName) || (comet && model.test(file.fileName))) {
          this.error(`Unexpected asset: ${file.fileName}`);
        }
        if (file.type !== 'chunk') continue;
        for (const raw of file.moduleIds) {
          const id = raw.replaceAll('\\', '/');
          if (/\/proof\//i.test(id) || (comet && (renderer.test(id) || model.test(id)))) {
            this.error(`Unexpected module in ${file.fileName}: ${id}`);
          }
        }
      }
      if (!comet) {
        if (!entry || !tab || !stage || !entry.dynamicImports.includes(tab.fileName)
            || !tab.dynamicImports.includes(stage.fileName)) {
          return this.error('Pro must load the tab and renderer on demand');
        }
        // 진입점을 우회하는 경로를 정적·동적 의존성 양쪽에서 찾는다.
        for (const [gate, parent, target] of [[tab, entry, world], [stage, tab, renderer]] as const) {
          const reachable = new Set(chunks.filter(c => c.isEntry));
          for (const chunk of reachable) {
            const leak = chunk.moduleIds.find(id => target.test(id.replaceAll('\\', '/'))
              || (gate===stage && model.test(id)));
            if (leak) this.error(`Unexpected eager module: ${leak}`);
            for (const name of [...chunk.imports,...chunk.dynamicImports]) {
              if (chunk===parent && name===gate.fileName && !chunk.imports.includes(name)) continue;
              const child=chunks.find(c => c.fileName===name);
              if (child) reachable.add(child);
            }
          }
        }
      }

      // Follow every route into shared code, including lazy screens. Only Pro may cross the gate.
      const shared = new Set(chunks.filter(c => comet || c.isEntry).map(c => c.fileName));
      for (const name of shared) {
        const chunk = bundle[name];
        if (chunk?.type !== 'chunk') continue;
        const leak = chunk.moduleIds.find(id => gameModule.test(id.replaceAll('\\', '/')));
        if (leak) this.error(`${comet ? 'Comet' : 'Shared Pro UI'} includes a game module in ${name}: ${leak}`);
        for (const id of chunk.imports) shared.add(id);
        for (const id of chunk.dynamicImports) {
          if (id !== entry?.fileName) shared.add(id);
        }
      }
      if (!comet) return;
      for (const output of Object.values(bundle)) {
        const source = output.type === 'chunk' ? output.code : output.source;
        if (typeof source !== 'string') continue;
        for (const pattern of friendContent) {
          const leak = source.match(pattern);
          if (leak) this.error(`Game content in Comet ${output.fileName}: ${leak[0]}`);
        }
      }

      // Public assets are opt-in on Comet, including any future game artwork or audio.
      for (const fileName of ['card-frame.html', 'icon.svg', 'manifest.webmanifest']) {
        this.emitFile({ type: 'asset', fileName, source: readFileSync(root + '/public/' + fileName) });
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  const comet = mode === 'comet';
  return {
    plugins: [react(), uiBundle(comet)],
    base: basePath,
    publicDir: comet ? false : 'public',
    build: {
      outDir: comet ? 'dist-comet' : 'dist',
      sourcemap: false,
      // Vite는 트리 셰이킹 전에 URL 자산을 내보낸다. 기기별 진입점도 분석 전에 분리한다.
      rollupOptions: comet ? { external: ['./game/ProGame'] } : {},
    },
    test: { globals: true, environment: 'node' },
  };
});
