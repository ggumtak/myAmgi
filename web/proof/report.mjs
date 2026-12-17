import { readFile, stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { out } from './build.mjs';

const read=async name=>JSON.parse(await readFile(resolve(out,name+'.json')));
const {results:r,build,browser,at,environment,baseline}=await read('metrics');
const lines=['# 창가 책방 측정 기록','',at+' · Chrome '+browser,'',environment,'',
  '검사 대상의 SHA-256은 `'+build+'`이다. 기준판은 `'+baseline+'`이다.','',
  '[휴대폰 화면](tab.png) · [넓은 화면](wide.png) · [각 화면 원본](rooms/) · [측정값](metrics.json)',
  '','## 탭에서 측정한 값','',
  '감속 조건에서는 CPU를 4배 느리게 설정하고 메모리와 코어 수를 낮게 보고했다. 그림 조건에서는 WebGL을 차단했다.',
  '복잡한 배치의 감속 검사에서는 WebGL을 지원해도 렌더러가 스스로 그림을 선택해야 한다.','',
  '|조건|처음 열기 p95 (ms)|다시 열기 p95 (ms)|첫 입체 p95 (ms)|최저 fps|간격 p95 (ms)|호출|삼각형|텍스처 (B)|화소 배율|',
  '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|'];
const row=(...cells)=>lines.push('|'+cells.join('|')+'|');
for (const [key,condition] of Object.entries({desktop:'기본',cpu4:'감속',flat:'그림',flat4:'그림 감속'})) {
  const load=r['opening_'+key],act=r['interaction_'+key];
  row(condition,load.cold?.first.p95,load.warm?.first.p95,load.cold?.gl?.p95??'해당 없음',
    act.fps,act.gap,act.calls,act.triangles,act.bytes,act.dpr);
}
for (const [key,condition] of [['busy','복잡한 배치'],['limited','복잡한 배치 감속']]) {
  const act=r[key];
  if (act) row(condition,'—','—','—',act.fps,act.gap,act.calls,act.triangles,act.bytes,act.dpr);
}
lines.push('','- 처음 열기의 기준은 기본 900 ms, 감속 1,500 ms, 그림 900 ms다. 다시 열기는 각각 250, 450, 250 ms다.',
  '- 첫 입체 화면은 기본 1,800 ms, 감속 3,000 ms 이내다. 움직이는 동안 30 fps를 목표로 최소 28, 24, 24 fps와 간격 p95 40, 50, 50 ms를 검사한다.',
  '- 기본과 감속에서 삼각형 수는 80,000개와 40,000개, 그리기 호출은 45회와 26회, GPU 텍스처는 32 MiB와 20 MiB까지다. 그림 화면은 세 항목 모두 0이어야 한다.');
lines.push('','## 탭을 드나든 뒤','','다섯 번째와 마지막 방문을 마치고 메모리를 회수한 뒤 힙과 남은 객체 수를 비교한다.','',
  '|조건|횟수|힙 차이 (B)|노드 차이|수신기 차이|캔버스|문맥|비트맵|텍스처 (B)|',
  '|---|---:|---:|---:|---:|---:|---:|---:|---:|');
for (const [key,label] of Object.entries({desktop:'기본',cpu4:'감속',flat:'그림',flat4:'그림 감속'})) {
  const samples=r['cycles_'+key]?.samples;
  if (!samples) continue;
  const a=samples[1], b=samples.at(-1);
  row(label,b.cycle,b.heap-a.heap,b.nodes-a.nodes,b.listeners-a.listeners,b.canvases,b.contexts,b.bitmaps,b.bytes);
}
if (r.contrast?.samples) {
  const values=r.contrast.samples.map(item=>item.minimum.toFixed(2));
  lines.push('','책 보내기 버튼이 활성화될 때 최소 명암비는 밝은 테마에서 '+values[0]+'대 1, 어두운 테마에서 '+values[1]+'대 1이었다.');
}

const cast=Object.values(await read('colors').catch(()=>({})));
if (cast.length && cast.every(c=>c.gl?.eyes && c.flat?.eyes)) {
  const stamp=(await stat(resolve(out,'colors.json'))).mtime.toISOString();
  lines.push('','## 원본과의 비교','',stamp+'에 별도로 만든 [비교 기록](colors.json)이다. 256픽셀 정면에서 두 색상을 각각 원본과 맞췄다.',
    '','[친구들](cast.png) · [동작](motions30.png) · [옷](wardrobe.png) · [그림](illustrated.png)','',
    '|표현|통과|최소 윤곽 일치율|눈·코·입 최대 오차 (px)|눈 반짝임 누락|부위별 최대 색차|국소 최대 색차|',
    '|---|---:|---:|---:|---:|---:|---:|');
  const max=(records,select)=>Math.max(...records.flatMap(select));
  for (const [key,name] of [['gl','입체'],['flat','그림']]) {
    const samples=cast.map(c=>c[key]);
    row(name,samples.filter(s=>s.ok).length+' / '+samples.length,Math.min(...samples.map(s=>s.overlap))+'%',
      max(samples,s=>[...s.eyes,...s.nose,...s.mouth]),samples.filter(s=>s.lights.length!==2||s.lights.some(n=>!n)).length,
      max(samples,s=>[s.head,s.body,...s.cheeks]),max(samples,s=>s.maxPatch));
  }
  row('기준','모두','98% 이상','2 이하','0','4 이하','10 이하');
  if (cast.every(c=>c.edges)) {
    const edges=cast.map(c=>c.edges);
    lines.push('','512픽셀 원본과 비교한 얼굴 경계 검사에서 '+edges.filter(e=>e.ok).length+' / '+edges.length+
      '장이 통과했다. 새로 생긴 선의 가장 큰 연결 영역은 '+Math.max(...edges.map(e=>e.largest))+
      '픽셀이고 한 얼굴의 합계는 최대 '+Math.max(...edges.map(e=>e.count))+'픽셀이다.');
  }
  if (cast.every(c=>c.detached)) {
    const areas=cast.flatMap(c=>c.detached);
    lines.push('','[확대한 얼굴](faces.png) · [각도와 동작](angles/)','',
      '각도와 동작별 윤곽 '+areas.length+'장에서 따로 떨어진 부분의 최대 크기는 '+Math.max(...areas)+'픽셀이다. 16픽셀 미만이어야 한다.');
  }
  if (cast.every(c=>c.paws)) {
    const paws=cast.flatMap(c=>c.paws);
    lines.push('','손발 음영은 '+paws.filter(p=>p.samples>0 && !p.count).length+' / '+paws.length+
      '장이 통과했다. 같은 표면의 여덟 이웃보다 14단계 이상 어두운 화소는 총 '+
      paws.reduce((sum,p)=>sum+p.count,0)+'개다. 최대 밝기 차이는 '+max(paws,p=>p.peak)+'단계다.');
  }
  const feet=cast.map(c=>c.contact).filter(Boolean), looks=cast.map(c=>c.fit).filter(Boolean);
  if (feet.length && looks.length)
    lines.push('','색차는 CIEDE2000으로 계산했다. 발이 바닥에서 가장 많이 떨어진 거리는 '+max(feet,c=>c.maxGap)+'픽셀이다. 허용 거리는 2픽셀이다.',
      '옷의 부착 위치를 '+looks.reduce((n,f)=>n+f.count,0)+'회 검사했다. 기준을 벗어난 모형은 접지 '+feet.filter(c=>!c.ok).length+'개, 옷 '+looks.filter(c=>!c.ok).length+'개다.');
}

lines.push('','## 정산과 복습','','로컬 합성 호스트의 응답 시간에는 실제 기기의 저장 시간이 포함되지 않는다.','',
  '|조건|정산|검증과 직렬화|다시 계산|호스트 쓰기|전체 확인|복습 중앙값 차이|복습 p95 차이|',
  '|---|---:|---:|---:|---:|---:|---:|---:|');
for (const key of ['desktop','cpu4']) {
  const t=r['economy_'+key].timing;
  const pair=r['review_'+key];
  const delta=pair.audit?.delta??pair.delta;
  row(key==='desktop'?'기본':'감속',t?.settle.p95,t?.save.p95,t?.rebuild.p95,
    t?.loopbackWrite.p95,t?.loopbackCheckpoint.p95,delta?.median,delta?.p95);
}
lines.push('','단위는 ms이며 정산 항목은 p95이다. 기본과 감속에서 정산은 5와 12 ms, 검증과 직렬화는 3과 6 ms, 다시 계산은 150과 350 ms 이내여야 한다.',
  '복습 차이는 기준판을 뺀 값이다. 중앙값이 1 ms 또는 p95가 2 ms 이상 늘거나 신뢰 구간에서 증가가 보이면 표본을 더 모아 비교한다.','');
lines.push('|조건|판별에 쓴 표본 수 (각각)|기준판 중앙값 / p95|작업판 중앙값 / p95|채점 중 책방 요청|채점 중 그리기|',
  '|---|---:|---:|---:|---:|---:|');
for (const key of ['desktop','cpu4']) {
  const primary=r['review_'+key];
  if (!primary?.after) continue;
  const before=primary.audit?.base??primary.base.timing, after=primary.audit?.after??primary.after.timing;
  const timing=t=>t.median+' / '+t.p95;
  row(key==='desktop'?'기본':'감속',after.n,timing(before),timing(after),
    primary.after.room.length+primary.after.game.length,primary.after.renderer);
}
lines.push('');
const s=r.sizes;
if (s.archive) {
  lines.push('## 배포 크기 (B)','','|구분|압축|풀었을 때|APK|','|---|---:|---:|---:|');
  for (const [name,value] of [['Pro 기준판',s.archive.before.pro],['Pro 작업판',s.archive.after.pro],['Pro 증가량',s.delta],
    ['Pro 증가 한도',{zip:5600000,expanded:7000000,apk:12500000}],['Comet 작업판',s.archive.after.comet]])
    row(name,value.zip,value.expanded,value.apk??'미측정');
  lines.push('','전체 ZIP은 25,000,000 B, 풀었을 때 32,000,000 B까지다. APK는 같은 방식으로 묶고 내장 화면까지 일치한 경우에만 비교한다.','',
    '|항목|측정값 (B)|한도 (KiB)|','|---|---:|---:|');
  row('진입부 증가량',s.shell,2);
  row('화면과 로직 증가량',s.ui,95);
  row('입체 모듈과 디코더',s.engine,255);
  row('스크립트 증가량',s.added,350);
  row('Pro 스크립트',s.current.total,680);
  row('Comet 스크립트',s.other.total,680);
  row('책방 자료',s.data,100);
  row('추가 설정',s.extra,16);
  row('전체 게임 설정',s.envelope,32);
  lines.push('','스크립트와 자료는 gzip으로 압축했다. 설정은 합성 기록에서 가장 큰 값을 압축 없이 비교했다.','');
}
const long=await read('energy').catch(()=>null);
if (long?.build===build && long.results.desktop.idle) {
  const o=long.results.desktop;
  lines.push('## 유휴 확인','','정지 그림 150초, 놀이 300초, 유휴 150초를 차례로 측정했다. 정지 그림 대비 CPU 사용량은 코어 하나를 기준으로 '+o.delta+'%p 차이였다.',
    '유휴 중 '+o.idle.paints+'회, 탭을 나온 뒤 '+o.exit.paints+'회 그렸다. CPU 사용량 차이가 0.5%p 미만이고 두 구간에서 그리기가 없어야 한다.','');
}
lines.push('## 실제 기기에서 확인할 항목','',
  '- 기본과 저사양에서 저장 p95 50, 100 ms와 전체 조회·정산 p95 500, 1,000 ms를 확인한다.',
  '- 기본, 저사양, 그림에서 프로세스 메모리 증가량을 측정한다. PSS 기준으로 안정 시 60, 40, 22 MiB, 최대 85, 60, 32 MiB 이내다.',
  '- 놀이 중 추가 소비 전력 목표는 기본 1.2 W, 저사양 1.0 W다. 발열과 실제 조작감도 확인한다.','');
const failed=Object.entries(r).filter(([,v])=>!v.ok).map(([k])=>k);
if (long?.build!==build || !long?.results.desktop.ok) failed.push('유휴 확인');
lines.push(failed.length?'다시 확인할 항목은 '+failed.join(', ')+'이다.':'실행한 브라우저 검사를 모두 통과했다.','');
await writeFile(resolve(out,'metrics.md'),lines.join('\n'));
