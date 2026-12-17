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
  /ProGame|동물키우기|새김콩|창가 책방|책 보내기|wr-scene|with-friends|#\/animals|room\.(wallet|ledger)|__THREE__|MeshoptDecoder|EXT_meshopt_compression|\.glb\b/,
  /mill-(?:goal|wallet|scene)|제본기|새싹 작업대|목표로 정하기|묶음 보기|모은 알|번째 만남|왕관 모습|드묾|아기용|레서판다/,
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
      const policy = JSON.parse(readFileSync(file, 'utf8'));
      // A local build without a versionCode is for sideloaded development only.
      const minBuild = policy.minBuild === 'apk'
        ? Number(env?.UI_NATIVE_BUILD ?? env?.BUILD_NUMBER ?? 2147483647) : policy.minBuild;
      if (!Number.isInteger(minBuild) || minBuild < 65 || minBuild > 2147483647 || policy.profileProtocol !== 2) {
        throw new Error(`${file}: invalid native compatibility settings`);
      }
      const version = `2.0.${env?.BUILD_NUMBER || '1'}`;
      this.emitFile({
        type: 'asset', fileName: 'ui-version.json',
        source: JSON.stringify({ version, minBuild, flavor: comet ? 'comet' : 'pro', profileProtocol: 2 }) + '\n',
      });
      const chunks = Object.values(bundle).filter(chunk => chunk.type === 'chunk');
      const entryFor = (suffix: string) => chunks.find(c => c.isDynamicEntry &&
        c.moduleIds.some(id => id.replaceAll('\\', '/').endsWith(suffix)));
      const entry = entryFor('/src/game/ProGame.tsx');
      const tab = entryFor('/src/game/world/View.tsx');
      const stage = entryFor('/src/game/world/visual/Stage.ts');
      const model = /\.(?:glb|gltf)(?:\.pack)?(?:\?|$)/i;
      // Keep the embedded and extracted installations small. Only the on-demand
      // model loader expands these, one requested file at a time. AAPT strips .gz suffixes.
      if (!comet) {
        const { gzipSync } = await nodeImport('node:zlib');
        for (const file of Object.values(bundle)) {
          if (file.type === 'asset' && file.fileName.endsWith('.glb.pack'))
            file.source = gzipSync(file.source, { level: 9 });
        }
      }
      const renderer = /\/node_modules\/three\//;
      // Save validation shares the pure record codecs. UI, art and scene logic remain tab-only.
      const world = /\/src\/game\/world\/(?!(?:records|inventory|placement|state|delivery)\.ts$|folio\.json$)/;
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
    async writeBundle(options) {
      const nodeImport = (specifier: string) => import(/* @vite-ignore */ specifier);
      const fs = await nodeImport('node:fs');
      const { createHash } = await nodeImport('node:crypto');
      const dir = options.dir!;
      const hashes: Record<string, string> = {};
      const names: string[] = fs.readdirSync(dir, { recursive: true });
      for (const raw of names.sort()) {
        const name = raw.replaceAll('\\', '/');
        const file = dir + '/' + name;
        if (name === 'ui-checks.json' || !fs.statSync(file).isFile()) continue;
        hashes[name] = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
      }
      fs.writeFileSync(dir + '/ui-checks.json', JSON.stringify(hashes) + '\n');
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
      rollupOptions: comet ? { external: ['./game/ProGame'] } : {
        output: { assetFileNames: asset => 'assets/[name]-[hash][extname]'
          + (asset.names.some(name => name.endsWith('.glb')) ? '.pack' : '') },
      },
    },
    test: { globals: true, environment: 'node' },
  };
});
