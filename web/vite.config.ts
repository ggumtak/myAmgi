import { defineConfig, type Plugin } from 'vitest/config';
import react from '@vitejs/plugin-react';

const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
const basePath = env?.VITE_BASE_PATH || './';

function uiBundle(): Plugin {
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
        source: JSON.stringify({ version, minBuild, flavor: 'pro', profileProtocol: 2 }) + '\n',
      });
      const chunks = Object.values(bundle).filter(chunk => chunk.type === 'chunk');
      // Follow static imports only. Even a small import of a plan helper can
      // move the whole module ahead of the first usable deck list.
      const startup = new Set(chunks.filter(chunk => chunk.isEntry));
      for (const chunk of startup) {
        const eager = chunk.moduleIds.find(id =>
          /\/src\/jlpt\/(?:plan|usePlan|HomeCard|JlptView|homePrefs)\.tsx?$/.test(id.replaceAll('\\', '/')));
        if (eager) this.error(`JLPT planning must load after the deck list: ${eager}`);
        for (const name of chunk.imports) {
          const child = bundle[name];
          if (child?.type === 'chunk') startup.add(child);
        }
      }
      for (const file of Object.values(bundle)) {
        if (/(^|\/)proof(?:[.\/-]|$)/i.test(file.fileName)) {
          this.error(`Unexpected asset: ${file.fileName}`);
        }
        if (file.type !== 'chunk') continue;
        for (const raw of file.moduleIds) {
          const id = raw.replaceAll('\\', '/');
          if (/\/proof\//i.test(id)) {
            this.error(`Unexpected module in ${file.fileName}: ${id}`);
          }
        }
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

export default defineConfig({
  plugins: [react(), uiBundle()],
  base: basePath,
  build: {
    sourcemap: false,
  },
  test: { globals: true, environment: 'node' },
});
