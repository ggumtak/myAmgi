import { album, list, clothes, labels } from './portrait';
import { portraitSize } from '../src/game/world/visual/portraits';
import { lab, difference, faceEdges, detachedPixels, pawSpots } from './fidelity.mjs';

function canvas(width, height) {
  const image = document.createElement('canvas');
  image.width = width;
  image.height = height;
  const ctx = image.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  return ctx;
}

function page(title, columns, per, side, labels, dark = false, subjects = list) {
  const w = side * per + 16, h = side + 49;
  const ctx = canvas(w * columns + 24, Math.ceil(subjects.length / columns) * h + 86);
  const ink = dark ? '#f8e7ce' : '#513529';
  ctx.fillStyle = dark ? '#2e2434' : '#f7e7ce';
  ctx.fillRect(0,0,ctx.canvas.width,ctx.canvas.height);
  ctx.fillStyle = ink;
  ctx.font = 'bold 25px "Malgun Gothic"';
  ctx.fillText(title, 22,37);
  for (let col=0; col<columns; col++) {
    ctx.textAlign = 'center';
    ctx.font = 'bold 15px "Malgun Gothic"';
    labels.forEach((label,i) => ctx.fillText(label, 20+col*w+(i+.5)*side,64));
  }
  return {
    draw(index, n, image) {
      const x = index%columns*w + 12, y = Math.floor(index/columns)*h + 75;
      if (!n) {
        ctx.beginPath(); ctx.roundRect(x+3,y,w-6,h-6,18);
        ctx.fillStyle = dark ? '#493848' : '#fffcf5';
        ctx.fill();
        ctx.fillStyle = ink;
        ctx.font = 'bold 17px "Malgun Gothic"';
        const {friend, nickname} = subjects[index];
        ctx.fillText(nickname+' · '+friend, x+w/2, y+h-19);
      }
      const stamp=canvas(side,side);
      const half=canvas(256,256);
      half.drawImage(image,0,0,256,256);
      stamp.drawImage(side>=256?image:half.canvas,0,0,side,side);
      ctx.drawImage(stamp.canvas, x+8+n*side, y+4);
    },
    png() { return ctx.canvas.toDataURL(); },
  };
}

const pixels = canvas(256,256);
const full=canvas(512,512);
function nativePixels(image) {
  full.clearRect(0,0,512,512);
  full.drawImage(image,0,0,512,512);
  return full.getImageData(0,0,512,512).data;
}
function data(image) {
  pixels.clearRect(0,0,256,256);
  pixels.drawImage(image,0,0,256,256);
  return pixels.getImageData(0,0,256,256).data;
}
const rgb = (d,i) => [d[i],d[i+1],d[i+2]];
const center = a => a.sort((x,y)=>x-y)[Math.floor(a.length/2)];
function region([x,y], w,h, sample) {
  const result=[];
  for (let j=y-h;j<=y+h;j++) for(let i=x-w;i<=x+w;i++) result.push(sample((j*256+i)*4));
  return result;
}

function compare(reference, frame, marks) {
  const img=data(frame);
  let union=0,intersect=0;
  for (let i=3;i<img.length;i+=4) {
    const a=reference[i]>=128, b=img[i]>=128;
    union+=+(a||b);
    intersect+=+(a&&b);
  }
  const overlap=+(100*intersect/union).toFixed(3);
  // 원본에서 정한 작은 얼굴 영역을 정수 화소 단위로 맞춘다.
  const match = p => {
    let best=Infinity,offset=0;
    for (let dx=-4;dx<=4;dx++) for (let dy=-4;dy<=4;dy++) {
      const d=(dx+256*dy)*4;
      const score=region(p,9,9,i => Math.abs(img[i+d]-reference[i]) + Math.abs(img[i+d+1]-reference[i+1])
        + Math.abs(img[i+d+2]-reference[i+2])).reduce((a,b)=>a+b,0) + dx*dx + dy*dy;
      if(score<best){ best=score; offset=Math.hypot(dx,dy); }
    }
    return +offset.toFixed(2);
  };
  const delta = i => difference(lab(rgb(reference,i)),lab(rgb(img,i)));
  const patch = (p,w,h) => +center(region(p,w,h,delta)).toFixed(2);
  const eyes=marks.eyes.map(match);
  const nose=marks.nose.map(match);
  const mouth=marks.mouth.map(match);
  const lights=marks.lights.map(p=>region(p,2,2,i=>Math.min(...rgb(img,i))>204).filter(Boolean).length);
  const cheeks=marks.cheeks.map(p=>patch(p,4,2));
  const head=patch(marks.head,13,6);
  const body=patch(marks.body,13,6);
  const patches=[];
  for(let y=10;y<248;y+=12) for(let x=10;x<248;x+=12) {
    const swatch=region([x,y],6,6,i=>reference[i+3]===255?delta(i):undefined);
    if(!swatch.includes(undefined)) patches.push([+center(swatch).toFixed(2),x,y,
      ...[reference,img].map(frame=>[0,1,2].map(k=>center(region([x,y],6,6,i=>frame[i+k]))))]);
  }
  const worst=patches.sort((a,b)=>b[0]-a[0])[0];
  const maxPatch=worst[0];
  const ok=overlap>=98 && Math.max(...eyes,...nose,...mouth)<=2 && lights.length===2 && eyes.length===2
    && Math.min(...lights)>0 && Math.max(head,body,...cheeks)<=4 && maxPatch<=10;
  return {ok,overlap,eyes,nose,mouth,lights,head,body,cheeks,maxPatch,worst};
}

const peakAt = file=>({frog:.25,puppy:.43,otter:.39,owl:.24,tiger:.24,sloth:.72,seal:.42,deer:.26,unicorn:.29}[file]??.53);

// 각도와 손이 드러나는 순간을 실제 입체 재질과 관절로 렌더링한다.
export async function inspectCast(marks) {
  const padding=1.1;
  // 작업실에서 살짝 돌려 둔 몸과 머리를 되돌려 얼굴 정면과 양쪽 45도를 본다.
  const front=.26-.046;
  const angles=[front-Math.PI/4,front,front+Math.PI/4,front+Math.PI];
  const details={};
  const studio=await album(1024,padding);
  const side=560, gap=12, rowHeight=side+40+gap, view=704, motion=616;
  const faces=canvas(6*(side+gap), Math.ceil(list.length/3)*rowHeight);
  faces.fillStyle='#ebddc9';
  faces.fillRect(0,0,faces.canvas.width,faces.canvas.height);
  function tile(sheet, image, x,y,side,label,src=[0,0,1024]) {
    sheet.fillStyle='#fff8ec';
    sheet.fillRect(x,y,side,side+40);
    sheet.drawImage(image,...src,src[2],x,y,side,side);
    sheet.fillStyle='#593b31';
    sheet.font='bold 20px "Malgun Gothic"';
    sheet.textAlign='center';
    sheet.fillText(label,x+side/2,y+side+26);
  }
  try {
    for (const [i,{file,nickname,friend}] of list.entries()) {
      const actor=await studio.model(file);
      const views=canvas(4*view, 2*(view+40));
      const actions=canvas(5*motion, 2*(motion+40));
      try {
        for(const [row,look] of ['basic','crown'].entries()) {
          const which=row?'왕관':'기본';
          const id=file+(row?'-star':'');
          const head=marks[id].head;
          const detached=[], paws=[];
          details[id]={detached,paws};
          const span=(file==='hamster'?2.54:2.14)*1024/portraitSize(file,look)/padding;
          const y=512+(head[1]*4+18-512)/padding;
          const crop=[512-span*.5,y-span*.5,span].map(Math.round);
          for (const [col,yaw] of angles.entries()) {
            const image=actor.draw(look,yaw);
            detached.push(detachedPixels(nativePixels(image)));
            tile(views,image,col*view,row*(view+40),view,nickname+' · '+which);
            if (yaw===front) tile(faces,image,(i%3*2+row)*(side+gap)+gap/2,Math.floor(i/3)*rowHeight+gap/2,side,
              nickname+' · '+friend+' · '+which,crop);
          }
          const poses=[['p0',.58,0],['p1',file === 'fox' ? .4 : .45,0],['p2',.25,-.19],['p2',.75,.44],['p3',peakAt(file),0]];
          for(const [col,[clip,t,yaw]] of poses.entries()) {
            const image=actor.draw(look,yaw,clip,t);
            const lit=nativePixels(image);
            detached.push(detachedPixels(lit));
            tile(actions,image,col*motion,row*(motion+40),motion,
              nickname+' · '+['숨 고르기','쓰다듬기','나르기','나르기','재주'][col]);
            paws.push(pawSpots(lit,nativePixels(actor.pawRegions())));
          }
        }
        await window.savePlate('angles/'+file+'-views',views.canvas.toDataURL());
        await window.savePlate('angles/'+file+'-actions',actions.canvas.toDataURL());
      } finally { actor.remove(); views.canvas.width=actions.canvas.width=0; }
    }
    await window.savePlate('faces',faces.canvas.toDataURL());
    for(let row=0;row<faces.canvas.height;row+=2*rowHeight) {
      const sheet=canvas(faces.canvas.width,2*rowHeight);
      sheet.drawImage(faces.canvas,0,-row);
      await window.savePlate('faces-'+(1+row/(2*rowHeight)),sheet.canvas.toDataURL());
      sheet.canvas.width=0;
    }
    return details;
  } finally { studio.dispose(); faces.canvas.width=0; }
}

export async function capture(marks, quick, plates) {
  const studio=await album(512);
  const sheets={
    cast:page('창가 책방   /   친구들',5,3,144,['원본','입체','그림']),
    motions30:page('작은 몸짓',4,4,120,['숨 고르기','쓰다듬기','나르기','장기']),
    crown:page('왕관을 쓴 날',5,3,128,['원본','입체','그림']),
    evening:page('저녁빛',5,2,122,['기본','왕관'],true),
    wardrobe:page('옷 입어 보기',2,7,128,labels),
  };
  if (plates) {
    sheets.illustrated=page('그림으로 돌려 보기',2,7,128,labels);
    sheets.dressed=page('옷을 입고 움직이기',2,7,128,labels);
    sheets.paper=page('옷을 입고 움직이기  ·  그림',2,7,128,labels);
  }
  const results={};
  try {
    for (const [index,{file}] of list.entries()) {
      const actor=await studio.model(file);
      try {
        for (const look of ['basic','crown']) {
          const name=file+(look==='crown'?'-star':'');
          const sheet=look==='crown'?sheets.crown:sheets.cast;
          const ref=await actor.reference(look);
          const original=data(ref);
          const gl=actor.draw(look);
          const flat=await actor.flat(look);
          sheet.draw(index,0,ref); sheet.draw(index,1,gl); sheet.draw(index,2,flat);
          results[name]={gl:compare(original,gl,marks[name]), flat:compare(original,flat,marks[name])};
          results[name].edges=faceEdges(nativePixels(ref),nativePixels(gl),marks[name]);
          if (look==='basic') {
            results[name].contact=actor.soles();
            results[name].fit=actor.fittings();
          }
          if(!quick) sheets.evening.draw(index,look==='crown'?1:0,actor.draw(look,.2,null,0,true));
        }
        if(!quick) {
          const peak=peakAt(file);
          for(const [i,t] of [.58,.45,.25,peak].entries())
            sheets.motions30.draw(index,i,actor.draw('basic',i===2?-.19:0,'p'+i,t));
          for(const [i,look] of clothes.entries()){
            sheets.wardrobe.draw(index,i,actor.draw(look));
            if(plates) {
              sheets.illustrated.draw(index,i,await actor.flat(look,i%2?0:3));
              const j=(index+i)%3;
              sheets.dressed.draw(index,i,actor.draw(look,0,'p'+(j+1),[.45,.25,peak][j]));
              sheets.paper.draw(index,i,await actor.flat(look,[5,6,8][j]));
            }
          }
        }
      } finally { actor.remove(); }
    }
    const detailIds = ['squirrel','capybara','penguin','seal','frog','lion','redpanda','dragon'];
    const detail = page('조명과 표면',2,2,322,['원본','입체'],false,detailIds.map(id=>list.find(a=>a.file===id)));
    for(const [i,id] of detailIds.entries()){
      const actor = await studio.model(id);
      const look = i>=3 ? 'crown' : 'basic';
      const source = await actor.reference(look);
      const gl = actor.draw(look);
      if(!sheets.detail) sheets.detail=detail;
      detail.draw(i,0,source); detail.draw(i,1,gl);
      actor.remove();
    }
    window.getSheet=key=>sheets[key].png();
    return {results, names:quick?['cast','crown','detail']:Object.keys(sheets)};
  } finally { studio.dispose(); }
}
