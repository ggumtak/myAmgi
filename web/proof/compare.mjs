import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { build } from 'vite';
import { out, web } from './build.mjs';
import { score } from './fidelity.mjs';

export async function prepareComparison() {
  const source = resolve(out,'source');
  const images = ['dragon','dragon-star'];
  if (images.some(id => !existsSync(resolve(source,id+'.png')))) {
    await mkdir(source,{ recursive: true });
    if (!process.env.BLENDER) throw new Error('Set BLENDER to the Blender executable for the Cycles references.');
    execFileSync(process.env.BLENDER,['-b','--factory-startup','--python-exit-code','1',
      '-P',resolve(web,'art/friends/model.py'),'--','--out',source,'--size','768','--samples','96',
      '--device',process.env.CYCLES_DEVICE || 'cpu','--denoise',...images],{
      cwd: out, stdio: ['ignore','ignore','inherit'], env: { ...process.env, OPTIX_CACHE_PATH: out },
    });
  }
  const dir = resolve(out,'frames');
  await build({
    root: web, base: './', configFile: false, publicDir: false, logLevel: 'error',
    build: {
      outDir: dir, emptyOutDir: true,
      rollupOptions: {
        input: resolve(web,'proof/portrait.ts'), preserveEntrySignatures: 'strict',
        output: { entryFileNames: 'portrait.js' },
      },
    },
  });
  for (const id of images) await copyFile(resolve(source,id+'.png'),resolve(dir,id+'.png'));
}

async function portraits() {
  const { portrait } = await import('/frames/portrait.js');
  const engine = await portrait(768);
  const load = async src => {
    const image = new Image();
    image.src = src;
    await image.decode();
    return image;
  };
  const results = [];
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const cx = canvas.getContext('2d', {willReadFrequently:true});
  cx.imageSmoothingQuality = 'high';
  await document.fonts.load('800 22px "Pretendard Variable"');
  const sheet = document.createElement('canvas');
  sheet.width = 1560;
  sheet.height = 1552;
  const ctx = sheet.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.textAlign = 'center';
  const font = 'Pretendard Variable, Pretendard, sans-serif';
  try {
    for (const [i,id] of ['dragon','dragon-star'].entries()) {
      const look = i ? 'top' : 'base';
      const src = await load('/frames/'+id+'.png');
      const full = engine.draw(look);
      const gl = await load(full);
      const flat = await load('/friends/'+id+'.webp');
      const images = [src,gl,flat];
      const pixels = images.map(img => {
        cx.clearRect(0,0,256,256);
        cx.drawImage(img,0,0,256,256);
        return [...cx.getImageData(0,0,256,256).data];
      });
      const y = i*776;
      ctx.fillStyle = i ? '#142126' : '#fffaef';
      ctx.fillRect(0,y,1560,776);
      ctx.fillStyle = i ? '#334751' : '#e9e0d1';
      ctx.fillRect(520,y+36,1,700);
      ctx.fillRect(1040,y+36,1,700);
      for (const [column,img] of images.entries()) {
        const center = column*520+260;
        ctx.fillStyle = i ? '#e9f1ed' : '#47352b';
        ctx.font = '800 25px '+font;
        ctx.fillText(['Cycles 원본','입체 화면 · three.js','그림 화면'][column],center,y+51);
        ctx.drawImage(img,center-92,y+50,184,184);
        ctx.drawImage(img,center-248,y+220,496,496);
        ctx.font = 'bold 16px '+font;
        ctx.fillStyle = i ? '#c0cacb' : '#8a7663';
        ctx.fillText((i ? '왕관' : '기본')+'   ·   184 px   /   496 px',center,y+743);
      }
      results.push({ pixels, full, look });
    }
    return { sheet: sheet.toDataURL(), results, contact: engine.contact() };
  } finally { engine.dispose(); }
}

const save = (file, encoded) => writeFile(resolve(out,file),Buffer.from(encoded.split(',')[1],'base64'));

export async function compare(browser, origin) {
  const page = await browser.newPage();
  try {
    await page.goto(origin+'/proof.html?manual');
    const { sheet,results,contact } = await page.evaluate(portraits);
    await save('compare.png',sheet);
    const moments=await page.evaluate(async()=> (await import('/frames/portrait.js')).moments());
    await save('motions.png',moments);
    const stats = {};
    for (const {look,full,pixels} of results) {
      await save('gl-'+look+'.png',full);
      const [ref,gl,flat] = pixels.map(p => new Uint8Array(p));
      stats[look] = { gl:score(ref,gl,look), flat:score(ref,flat,look) };
    }
    return { ...stats, contact };
  } finally { await page.close(); }
}
