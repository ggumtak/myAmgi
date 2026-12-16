import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { build } from 'vite';
import react from '@vitejs/plugin-react';

export const web = fileURLToPath(new URL('../', import.meta.url));
export const out = resolve(web,'../.proof');

// A separate build, outside the directories the APK and OTA packagers consume.
export async function buildProof() {
  const graph = {};
  await build({
    root: web, base: './', configFile: false, publicDir: false, logLevel: 'error',
    plugins: [react(), {
      name: 'record-proof',
      generateBundle(_, bundle) {
        for (const chunk of Object.values(bundle)) {
          if (chunk.type === 'chunk') graph[chunk.fileName] = {
            modules: chunk.moduleIds.map(id => id.replaceAll('\\','/').split('/web/').pop()),
            imports: chunk.imports, lazy: chunk.dynamicImports,
          };
        }
      },
    }],
    build: {
      outDir: resolve(out,'web'), emptyOutDir: true, assetsInlineLimit: 0,
      rollupOptions: { input: resolve(web,'proof.html') },
    },
  });
  return graph;
}
