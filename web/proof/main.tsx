import { createStudyGame, profileClient } from '../src/components/study/studyGame';
import { bench, profiles } from './moments';

let commit:number|undefined;
const game=createStudyGame({ ...profileClient, async commit(request){
  const start=performance.now();
  const result=await profileClient.commit(request);
  commit=performance.now()-start;
  return result;
}},()=>{});

async function checkpoint() {
  commit=undefined;
  const start=performance.now();
  const result=await game.settle();
  if (result===undefined || commit===undefined) throw new Error('정산 결과를 확인하지 못했어요.');
  return {total:performance.now()-start,commit};
}

Object.assign(window,{__roomHarness:{bench,profiles,checkpoint}});
document.querySelector('#root')!.textContent='합성 기록 준비 완료';
