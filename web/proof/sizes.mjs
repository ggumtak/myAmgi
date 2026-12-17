import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { web, out } from './build.mjs';

function gzip(root) {
  const files = readdirSync(root,{recursive:true}).filter(n=>n.endsWith('.js')).map(n=>{
    const data = readFileSync(resolve(root,n));
    return {name:n.replaceAll('\\','/'),bytes:data.length,gzip:gzipSync(data).length};
  });
  const sum = key=>files.filter(f=>f.name.startsWith('assets/'+key+'-')).reduce((v,f)=>v+f.gzip,0);
  return {shell:sum('index'),engine:sum('Stage'),total:files.reduce((v,f)=>v+f.gzip,0),files};
}

const difference=(after,before)=>Object.fromEntries(Object.keys(after).map(k=>[k,
  before[k]==null || after[k]==null ? null : after[k]-before[k],
]));

export function sizes(profiles) {
  const archive = JSON.parse(execFileSync(process.env.PYTHON || (process.platform==='win32'?'python':'python3'),
    [resolve(web,'proof/archive.py')],{ encoding:'utf8' }));
  const {pro,comet} = archive.after;
  const delta=difference(pro,archive.before.pro);
  const main=gzip(resolve(out,'main/pro')), current=gzip(resolve(web,'dist')), other=gzip(resolve(web,'dist-comet'));
  const added=current.total-main.total;
  const engine=current.engine, shell=current.shell-main.shell;
  // The release used as a baseline already includes the renderer and the room.
  const ui=current.files.filter(f=>/^assets\/(?:ProGame|View|sound)-/.test(f.name)).reduce((v,f)=>v+f.gzip,0);
  const json=Buffer.concat(['folio.json','assets/fit.json','assets/centers.json'].map(n=>readFileSync(resolve(web,'src/game/world',n))));
  const data=gzipSync(json).length;
  const maxBytes=fn=>Math.max(...profiles.map(p=>Buffer.byteLength(JSON.stringify(fn(p)))));
  const extra=maxBytes(p=>Object.fromEntries(Object.entries(p)
    .filter(([key])=>['room.owned','room.theme','room.layout','room.goal','room.ledger','room.history'].includes(key))));
  const envelope=maxBytes(p=>p);
  const gates={
    zip:delta.zip<=5600000,expanded:delta.expanded<=7000000,
    pro:pro.zip<=25000000 && pro.expanded<=32000000,
    comet:comet.zip<=25000000 && comet.expanded<=32000000 && other.engine===0,
    apk:delta.apk==null?null:delta.apk<=12500000,
    shell:shell<=2*1024,ui:ui>0 && ui<=95*1024,engine:engine>0 && engine<=255*1024,
    added:Math.max(added,engine+ui+Math.max(shell,0))<=350*1024,production:Math.max(current.total,other.total)<=680*1024,
    data:data<=100*1024,extra:extra<=16*1024,envelope:envelope<=32*1024,
  };
  return {ok:!Object.values(gates).includes(false),gates,archive,delta,shell,ui,engine,added,
    main,current,other,data,extra,envelope};
}
