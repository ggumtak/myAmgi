import { initialWorld, type World } from '../src/game/world/state';
import { sample } from '../src/game/world/paths';
import { createStage } from '../src/game/world/visual/Stage';
import { drawFlat, Pictures, contact } from '../src/game/world/visual/FlatView';
import { accents, bookLight } from '../src/game/world/visual/accents';

// Deterministic samples from the actual two adapters. Independent of the
// performance run, without pausing the browser clock to get a screenshot.
export async function moments() {
  const cases: [string, Partial<World>, number, boolean][] = [
    ['왕관', { look:'top' }, 1, false],
    ['목도리', { look:'wrap', yaw:-.5 }, 1, true],
    ['날개 · 왼쪽', { look:'pair', yaw:-.5 }, 1, true],
    ['날개 · 오른쪽', { look:'pair', yaw:.88, lamp:-1 }, 1, false],
    ['쓰다듬기', { look:'wrap', motion:'p1' }, .455, false],
    ['책 보내기', { look:'pair', motion:'p2', book:1 }, .483, false],
    ['책 들기 · 왼쪽', { look:'wrap', motion:'p2', book:1 }, .305, false],
    ['책 들기 · 오른쪽', { look:'top', motion:'p2', book:-1 }, .305, true],
    ['재주 보기 · 왼쪽', { look:'base', motion:'p3', book:-1, lamp:-1 }, .518, true],
    ['재주 보기 · 오른쪽', { look:'top', motion:'p3', book:1 }, .647, true],
  ];
  const side=354, margin=18, header=41;
  const width=side*2+margin*2, height=side+header+margin;
  const contactSheet=document.createElement('canvas');
  contactSheet.width=width*2;
  contactSheet.height=height*cases.length/2;
  const sheet=contactSheet.getContext('2d')!;
  const square=()=>{
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=side*2;
    return canvas;
  };
  const gl=square(), flat=square(), overlay=square();
  const fx=overlay.getContext('2d')!;
  const context=gl.getContext('webgl2',{antialias:true})!;
  const shade=contact(), glow=bookLight();
  const art=new Pictures();
  const controller=new AbortController();
  await art.ensure(initialWorld(),false,false,controller.signal);
  const stage=await createStage({canvas:gl,context},controller.signal,art,shade);
  try {
    sheet.imageSmoothingQuality='high';
    sheet.textBaseline='middle';
    for (const [i,[label,properties,at,night]] of cases.entries()) {
      const model={ ...initialWorld(), ...properties };
      const frame=sample(model,night,at);
      await art.ensure(model,night,false,controller.signal);
      const start=(i%2)*width, y=Math.floor(i/2)*height;
      sheet.fillStyle=night?'#15242a':'#fff7ec';
      sheet.fillRect(start,y,width,height);
      sheet.fillStyle=night?'#fff7e7':'#233542';
      sheet.font='bold 17px "Pretendard Variable", sans-serif';
      sheet.fillText(label,start+margin,y+header/2);
      stage.draw(frame,side*2);
      drawFlat(flat.getContext('2d')!,frame,art,shade);
      accents(fx,frame,glow);
      for (const [j,image] of [gl,flat].entries()) {
        const x=start+margin/2+(side+margin)*j;
        sheet.save();
        sheet.textAlign='right';
        sheet.font='bold 14px "Pretendard Variable", sans-serif';
        sheet.fillText(j?'그림':'입체',x+side-8,y+header/2);
        sheet.beginPath();
        sheet.roundRect(x,y+header,side,side,20);
        sheet.clip();
        sheet.drawImage(image,x,y+header,side,side);
        sheet.drawImage(overlay,x,y+header,side,side);
        sheet.restore();
      }
    }
    return contactSheet.toDataURL();
  } finally {
    controller.abort();
    stage.dispose();
    context.getExtension('WEBGL_lose_context')?.loseContext();
    art.dispose();
  }
}
