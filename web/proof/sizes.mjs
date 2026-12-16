import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { web, out } from './build.mjs';

function gzip(root) {
  return Object.fromEntries(readdirSync(root,{recursive:true}).filter(n => n.endsWith('.js')).map(n => {
    const data = readFileSync(resolve(root,n));
    return [n.replaceAll('\\','/'), { bytes: data.length, gzip: gzipSync(data).length }];
  }));
}

export function sizes(graph) {
  const archive = JSON.parse(execFileSync(process.env.PYTHON || (process.platform==='win32'?'python':'python3'),
    [resolve(web,'proof/archive.py')],{ encoding:'utf8' }));
  const bundles = {
    pro: gzip(resolve(web,'dist')), comet: gzip(resolve(web,'dist-comet')), proof: gzip(resolve(out,'web')),
  };
  const sums = Object.fromEntries(Object.entries(bundles).map(([name,files])=>[
    name, Object.values(files).reduce((n,f)=>n+f.gzip,0),
  ]));
  const id = part => Object.keys(graph).find(key => graph[key].modules.some(name=>name.endsWith(part)));
  const shell=id('proof/main.tsx'), view=id('/world/View.tsx'), stage=id('/world/visual/Stage.ts');
  const lazy = graph[shell].lazy.includes(view) && graph[view].lazy.includes(stage)
    && !graph[shell].imports.length && graph[view].imports.every(n=>n===shell)
    && id('/three.module.js')===stage && id('/GLTFLoader.js')===stage && id('/meshopt_decoder.module.js')===stage;
  const ui=bundles.proof[view].gzip, renderer=bundles.proof[stage].gzip;
  // Count the two lazy chunks on top of the current Pro build as well.
  // The actual production builds must still contain neither of them.
  const projected=sums.pro+ui+renderer;
  const art = Object.entries(archive.proof.files);
  const total = pattern=>art.filter(([n])=>pattern.test(n)).reduce((a,[,bytes])=>a+bytes,0);
  const figure=total(/\/a0-.*\.glb$/), room=total(/\/(?:a1|[dr]\d+)-.*\.(?:webp|glb)$/);
  const raw = { figure, room, all:total(/\.(?:webp|glb)$/) };
  const gates = {
    lazy, figure: figure>0 && figure<=150000, room:room>0 && room<=350000,
    zip:archive.proof.zip<=1100000, pro:archive.pro.zip<=25000000 && archive.pro.expanded<=32000000,
    comet:archive.comet.zip<=25000000 && archive.comet.expanded<=32000000,
    ui:ui<=95*1024, engine:renderer<=255*1024, added:ui+renderer<=350*1024,
    production:Math.max(sums.pro,sums.comet)<=680*1024,
    projected:projected<=680*1024,
    same:archive.pro.unchanged!==false && archive.comet.unchanged!==false,
  };
  return { gates, raw, ui, renderer, projected, sums, bundles, graph, archive, ok:Object.values(gates).every(Boolean) };
}
