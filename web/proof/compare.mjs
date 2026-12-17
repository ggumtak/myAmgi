import { mkdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { out, web } from './build.mjs';

function blender(file,args) {
  if (!process.env.BLENDER) throw new Error('원본 그림을 만들려면 BLENDER 경로를 지정해 주세요.');
  execFileSync(process.env.BLENDER,['-b','--factory-startup','--python-exit-code','1','-P',resolve(web,file),'--',
    '--device',process.env.CYCLES_DEVICE || 'cpu',...args],{
    cwd:out, stdio:['ignore','ignore','inherit'],env:{...process.env,OPTIX_CACHE_PATH:out},
  });
}

export async function prepareComparison() {
  const dir=resolve(out,'reference');
  await mkdir(dir,{recursive:true});
  const markFile=resolve(out,'studio/marks.json');
  if (!existsSync(markFile) || !Object.values(JSON.parse(await readFile(markFile))).every(m=>m.body && m.lights))
    blender('art/world/export.py',['--out',resolve(out,'registration'),'registration']);
  const marks=JSON.parse(await readFile(markFile));
  const missing=Object.keys(marks).filter(id=>!existsSync(resolve(dir,id+'.png')));
  if (missing.length) blender('art/friends/model.py',
    ['--out',dir,'--size','512','--samples','112','--denoise',...missing]);
  return marks;
}
