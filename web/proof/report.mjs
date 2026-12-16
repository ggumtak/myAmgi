// Offline companion to metrics.json. All images are local, with no host bridge.
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { out } from './build.mjs';

const read = async file => JSON.parse(await readFile(resolve(out,file),'utf8'));
const optional=file=>read(file).catch(e=>{
  if (e.code!=='ENOENT') throw e;
});
const {at,results:r,browser,build}=await read('metrics.json');
const soak=await optional('soak.json');
const energy=build && build===soak?.build && browser===soak.browser ? soak.results.desktop : undefined;
const motion=await optional('motion.json');
const history=await optional('metrics-flagged.json');
const followup=await optional('review-audit.json');
const s=r.sizes;
const n=value=>Number(value).toLocaleString('ko-KR',{maximumFractionDigits:3});
const mib=value=>n(value/1048576);
const rows=(heads,list)=>'<div class="table"><table><thead><tr>'+heads.map(h=>'<th>'+h+'</th>').join('')+
  '</tr></thead><tbody>'+list.map(row=>'<tr>'+row.map((v,i)=>i?'<td>'+v+'</td>':'<th scope="row">'+v+'</th>')
    .join('')+'</tr>').join('')+'</tbody></table></div>';
const labels={desktop:'입체',cpu4:'입체 · 감속',flat:'그림',flat4:'그림 · 감속'};
const ids=Object.keys(labels);
const times=ids.map(id=>{
  const a=r['opening_'+id],b=r['interaction_'+id];
  return [labels[id],a?.cold?.p95 ?? '—',a?.warm?.p95 ?? '—',a?.gl?.p95 ?? '—',b?.turn?.fps ?? '—',
    b?.minFps ?? '—',b?.turn?.gap?.p95 ?? '—',b?.animation?.p95 ?? '—'];
});
const reviewers=['desktop','cpu4'].map(id=>{
  const v=r['review_'+id];
  if (!v?.after) return [labels[id],'측정 실패','—','—','—','—','—'];
  const t=({timing:p})=>p.median+' / '+p.p95;
  return [labels[id],v.base.timing.n,t(v.base),t(v.after),v.after.game.length+v.after.proof.length,
    v.after.graphs.length,v.after.renderer];
});
const render=ids.map(id=>{
  const {metrics:m,settled}=r['interaction_'+id] || {};
  if (!m) return [labels[id],'측정 실패','—','—','—','—'];
  return [labels[id],n(m.triangles),m.calls,mib(m.textures),mib(m.maxBitmap),settled.paints];
});
const colors=['base','top'].filter(look=>r.fidelity?.[look]).flatMap(look=>
  ['gl','flat'].map(mode=>{
    const {overlap,offset,patches,lights}=r.fidelity[look][mode];
    return [(look==='base'?'기본':'왕관')+' · '+(mode==='gl'?'입체':'그림'),overlap+'%',
      Math.max(...Object.values(offset)),patches.body,Math.max(patches.left,patches.right),
      Math.max(...Object.values(patches)),Math.min(...lights)>0?'양쪽':'확인 필요'];
  }));
const contact=r.fidelity?.contact;
function investigation(data,audit) {
  const delta=(label,v)=>[label,v.pairs ?? v.base.timing.n,v.delta.median,v.delta.p95,
    v.delta.ciMedian.join(' ~ '),v.delta.ci95.join(' ~ ')];
  return rows(['측정','비교 쌍','중앙값 차이 ms','p95 차이 ms','중앙값 95% 신뢰구간','p95 95% 신뢰구간'],[
    delta('첫 측정',data),...audit.extra.map((v,i)=>delta('추가 '+(i+1),v)),
    delta('방문 실험 합계',audit),delta('두 세션 모두 미방문',audit.noVisit),
  ]);
}
const current=['desktop','cpu4'].map(key=>{
  const v=r['review_'+key];
  return v?.audit?'<h3>'+labels[key]+' · 추가 확인</h3>'+investigation(v,v.audit):'';
}).join('');
const earlier=history && followup && history.at!==at && Object.keys(labels).find(key=>
  history.results['review_'+key]?.delta?.investigate);
const failed=!r.screens?.ok || Object.values(r).some(v=>!v.ok) || energy?.ok===false;
const badge=failed?'추가 검토 필요':'Chrome 검사 통과';
const html=`<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>창가 책방 · 화면 검증</title>
<style>
*{box-sizing:border-box}body{margin:0;color:#253b3d;background:#fcf7ed;font:16px/1.65 system-ui,sans-serif;word-break:keep-all}
main{max-width:1120px;margin:auto;padding:26px 28px 72px}h1,h2{margin:0;letter-spacing:-.04em;line-height:1.25}
h1{font-size:clamp(32px,5vw,56px)}h2{font-size:25px;margin:40px 0 12px}p{margin:9px 0 17px}
header{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap;margin:16px 0}
a{color:#046654;text-underline-offset:4px}small{color:#586c6e}
.badge{background:#d3f1dc;color:#125644;padding:6px 14px;border-radius:18px;font-weight:bold}
.badge.pending{background:#ffe2af;color:#734009}
nav,.bar{display:flex;gap:16px;align-items:center;flex-wrap:wrap}nav a{font-weight:650}
figure{margin:0}figcaption{font-weight:700;margin:0 0 9px}img{width:100%;display:block;border-radius:16px}
video{display:block;width:100%;height:auto;border-radius:16px;margin-bottom:18px}
.bar{justify-content:space-between;padding:14px 0}select{font:inherit;border-radius:10px;padding:5px 15px;background:white;color:inherit;border:1px solid #bcb7a9}
.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px;text-align:center}
.pair img{width:auto;max-width:100%;margin-inline:auto;box-shadow:0 5px 18px #4f321914}
.table{overflow:auto;border-radius:15px;background:#fff;border:1px solid #e8e1d2;margin-bottom:12px}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums;white-space:nowrap;text-align:right;font-size:15px}
th:first-child{text-align:left}th,td{padding:11px 14px}thead{background:#193c38;color:white}tbody tr+tr{border-top:1px solid #eee8df}
@media(max-width:650px){main{padding:14px}.pair{grid-template-columns:1fr}h2{font-size:22px}.table{font-size:13px}}
</style></head><body><main>
<header><h1>창가 책방</h1><span class="badge${failed?' pending':''}">${badge}</span></header>
<nav><a href="#compare">원본 대조</a><a href="#action">동작과 옷</a><a href="#speed">성능</a>
<a href="#review">학습 전환</a><a href="metrics.json">측정 원본</a></nav>
<h2>같은 방의 두 화면</h2>
<div class="bar"><label>화면 너비 <select id="width">${[320,360,390,840,1024].map(w=>
  '<option '+(w===390?'selected ':'')+'value="'+w+'">'+w+' px</option>').join('')}</select></label>
<label>배경 <select id="theme"><option value="light">밝게</option><option value="dark">어둡게</option></select></label>
<small>그림을 누르면 원래 크기로 엽니다.</small></div>
<div class="pair">${[['gl','입체 화면'],['flat','그림 화면']].map(([id,label])=>
  '<figure><figcaption>'+label+'</figcaption><a href="rooms/'+id+'-390-light.png">'+
  '<img data-id="'+id+'" src="rooms/'+id+'-390-light.png" alt="'+label+'"></a></figure>').join('')}</div>
<script>
function choose(){
  const width=document.getElementById('width').value;
  const theme=document.getElementById('theme').value;
  for(const image of document.querySelectorAll('[data-id]')){
    const file='rooms/'+image.dataset.id+'-'+width+'-'+theme+'.png';
    image.src=file;image.parentElement.href=file;
  }
}
document.querySelectorAll('select').forEach(el=>el.addEventListener('change',choose));choose();
</script>
<h2 id="compare">원본과 정면 대조</h2>
<p>동일한 카메라 구도에서 256 px로 축소해 측정했습니다. 표의 색 차이는 각 영역의 ΔE₀₀ 중앙값입니다.</p>
${rows(['모습','겹침','최대 중심 차이 (px)','몸','볼','최대 색 차이','눈의 반사광'],colors)}
<a href="compare.png"><img loading="lazy" src="compare.png" alt="Cycles 원본과 입체 및 그림 화면 정면 비교"></a>
<h2 id="action">동작과 옷</h2>
${build && build===motion?.build?'<video controls playsinline muted preload="metadata" width="1200" height="704" aria-label="같은 시점의 두 화면 동작 비교" src="motion.webm"></video>':''}
${contact?'<p>양방향으로 책을 나르며 지지하는 발과 그림자의 접지 상태를 '+n(contact.count)+'회 검사했습니다. '+contact.side+' px 화면에서 최대 수직 간격은 '+contact.maxGap+' px입니다.</p>':''}
<a href="motions.png"><img loading="lazy" src="motions.png" alt="같은 시점의 회전, 옷과 책 전달"></a>
<h2 id="speed">표시 속도와 렌더링</h2>
<p>Chrome ${browser}에서 측정했습니다. 감속은 CPU를 4배 느리게 설정한 PC 근사치입니다. 최초와 재진입은 각 24회 중 95백분위 시간입니다.</p>
${rows(['설정','최초 ms','재진입 ms','첫 입체 ms','회전 fps','최저 평균 fps','회전 간격 p95 ms','동작 간격 p95 ms'],times)}
${rows(['설정','최다 삼각형','드로 호출','텍스처 추정 MiB','디코딩 그림 MiB','대기 프레임'],render)}
${!s?.archive?'<p>파일 크기를 확인하지 못했습니다.</p>':rows(['파일','바이트','한도'],[
  ['증분 ZIP',n(s.archive.proof.zip),'1,100,000'],['아기용 GLB',n(s.raw.figure),'150,000'],
  ['방과 소품',n(s.raw.room),'350,000'],['화면과 명령 gzip',n(s.ui),n(95*1024)],
  ['입체 엔진 gzip',n(s.renderer),n(255*1024)],['화면과 엔진 합계 gzip',n(s.renderer+s.ui),n(350*1024)],
  ['Pro에 두 청크를 더한 JS 추정치 gzip',n(s.projected ?? s.sums.pro+s.ui+s.renderer),n(680*1024)],
  ...['pro','comet'].flatMap((key,i)=>{
    const label=i?'Comet':'Pro';
    return [[label+' JS gzip',n(s.sums[key]),n(680*1024)],[label+' UI ZIP',n(s.archive[key].zip),'25,000,000'],
      [label+' UI 압축 해제',n(s.archive[key].expanded),'32,000,000']];
  })])}
${s?.archive?.pro.unchanged && s.archive.comet.unchanged ? '<p>Pro와 Comet 모두 변경 전 기준본과 파일마다 바이트 단위로 일치했습니다. 배포용 셸의 증가량은 0바이트입니다.</p>' : ''}
<h2 id="review">학습 전환과 자원 회수</h2>
<p>실제 배포용 화면에 합성 카드를 연결했습니다. 시간은 채점부터 다음 문제까지의 중앙값 / 95백분위입니다. 앱을 처음 열 때 읽는 기존 Pro 파일은 일반 채점 요청과 구분했습니다.</p>
${rows(['설정','비교 쌍','방 방문 전 ms','방 방문 후 ms','게임 요청','그래프 요청','방 프레임'],reviewers)}
${current}
${earlier?'<h3>이전 측정의 추가 확인 · '+labels[earlier]+'</h3><p><a href="metrics-flagged.json">이전 측정</a>에서 조사 기준에 이른 결과를 유지하고, 새 브라우저에서 준비 순서를 바꿔 세 번 더 측정했습니다. 두 세션 모두 방을 열지 않은 대조 실험은 합계에서 제외했습니다. <a href="review-audit.json">추가 측정 원본</a></p>'+investigation(history.results['review_'+earlier],followup):''}
${rows(['설정','입체 연결 손실 후 그림 표시 ms','진행 중인 동작 유지','수동 복원'],['desktop','cpu4'].map(id=>{
  const loss=r['behavior_'+id]?.loss;
  if (!loss) return [labels[id],'측정 실패','—','—'];
  return [labels[id],n(loss.switched.latency),loss.switched.moving?'유지':'확인 필요',loss.manual?'통과':'확인 필요'];
}))}
${rows(['설정','30회 후 그래픽 객체','추가 DOM 노드','추가 리스너'],['desktop','cpu4','flat'].map(id=>{
  const v=r['cycles_'+id];
  if (!v?.objects) return [labels[id],'측정 실패','—','—'];
  return [labels[id],Object.values(v.objects.after).reduce((a,b)=>a+b,0),v.growth.nodes,v.growth.jsEventListeners];
}))}
<p>동작 도중 화면을 닫을 때마다 자원 해제를 확인했습니다. 5회마다 종료 직후와 정지 확인 후의 값을 함께 기록했습니다. 표의 노드와 리스너 수는 정지 확인 후 준비 단계와 비교한 값입니다.</p>
<p><a href="rooms/fallback.png">컨텍스트 손실 직후</a> · <a href="rooms/blocked.png">WebGL 차단 화면</a></p>
${energy?.idle?'<p><a href="soak.json">10분 측정</a>에서 대기 중 프레임은 '+energy.idle.paints+'회이고, 정지 화면 대비 Chrome 렌더러와 GPU 프로세스의 CPU 차이는 '+energy.delta+'%p입니다.</p>':''}
<p>Android WebView의 메모리, 전력, 발열 및 실제 조작 성능은 기기에서 확인해야 합니다.</p>
</main></body></html>`;
await writeFile(resolve(out,'report.html'),html);
