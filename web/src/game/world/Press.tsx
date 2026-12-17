import { useId } from 'react';
import type { Mill } from '../work';

const tones = [
  ['#ffcc75','#d8793d','#934529'], ['#ebb586','#b96943','#733a30'],
  ['#fff0bb','#dfad71','#8a5342'], ['#ffd84a','#e48821','#994230'],
  ['#87cce3','#5064ad','#303652'], ['#e1eafa','#98b7cf','#545985'],
];

/** The stamp, lever, gears and thread are the same parts on the floor and on the quote. */
export function Press({s, preview = false}:{s:Mill; preview?:boolean}) {
  const id=useId();
  const [lit, face, edge]=tones[Number(s.grade%6n)];
  const count=preview||s.grade?7:s.part;
  const ahead=tones[Number((s.grade+1n)%6n)];
  const highlight=(n:number,color:string)=>!preview&&s.grade>0n&&s.part>=n?ahead[0]:color;
  const pattern=Number(s.grade/6n%4n);
  return <svg aria-hidden="true" viewBox="0 0 120 118" className="mill-press">
    <defs>
      <linearGradient id={id} x2="0" y2="1">
        <stop stopColor={lit}/><stop offset=".45" stopColor={face}/><stop offset="1" stopColor={edge}/>
      </linearGradient>
    </defs>
    <ellipse cx="60" cy="107" rx="56" ry="8" fill="#4f251f" opacity=".26"/>
    <g stroke={edge} strokeLinejoin="round" strokeWidth="3">
      <rect x="12" y="88" width="99" height="18" rx="6" fill={edge}/>
      <path d="M13 94Q9 92 14 86l8-9h78l9 10q5 8-4 8z" fill={lit}/>
      <rect x="24" y="39" width="13" height="47" rx="4" fill={face}/>
      <rect x="83" y="39" width="13" height="47" rx="4" fill={face}/>
      {count>=3 && <path d="M9 70h29l7 9H3Z" fill={highlight(3,'#f6ca73')}/>}
      <path d="M31 88v-8l13-8h34l11 7v10Z" fill="#fff4cd"/>
      <path d="M33 85h54" stroke="#ca7d45" strokeWidth="2"/>
      <path d="M29 80l14-10h35l12 10z" fill="#7edbc9" stroke="#297066"/>
      <path d="M43 81v8" stroke="#fc6d51" strokeWidth="5"/>
      <path d="M55 28V9h12v19" fill="#807672" stroke="#544543"/>
      <path d="M51 10h20" stroke="#604841" strokeWidth="9" strokeLinecap="round"/>
      {count>=1 && <g className="mill-lever">
        <path d="M61 19L101 8" stroke="#5b4844" strokeWidth="6" strokeLinecap="round"/>
        <circle cx="103" cy="8" r="7" fill={highlight(1,'#fb6749')} stroke="#a33527"/>
        <path d="M101 6l2-1" stroke="#ffceb0" strokeLinecap="round"/>
      </g>}
      <g className="mill-platen">
        <path d="M52 40h17v17H52Z" fill="#745849"/>
        <rect x="33" y="52" width="54" height="12" rx="5" fill={`url(#${id})`}/>
        {count>=5 && <path d="M29 64h62" stroke={highlight(5,'#536865')} strokeWidth="7" strokeLinecap="round"/>}
      </g>
      <rect x="15" y="22" width="90" height="23" rx="7" fill={`url(#${id})`}/>
      <path d="M22 26h71" stroke={lit} strokeWidth="4" strokeLinecap="round"/>
      <path d="M26 34h.5M94 34h.5" stroke="#ffde93" strokeWidth="6" strokeLinecap="round"/>
      <circle cx="60" cy="33" r="15" fill={count===7?'#ffcb38':'#1d997d'}/>
      {count===7 && <circle cx="60" cy="33" r="12" fill="#f39820" stroke="#fff4a0" strokeWidth="2"/>}
      <g fill="#fff7cb" stroke="none">
        {pattern===0 && <path d="M58 40Q45 33 51 28Q60 29 58 40M60 39Q58 25 71 25Q73 36 60 39"/>}
        {pattern===1 && <path d="M60 23l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1Z"/>}
        {pattern===2 && <path d="M52 31q4-5 8-1t8-1m-16 8q4-5 8-1t8-1" fill="none" stroke="#fff7cb" strokeWidth="3" strokeLinecap="round"/>}
        {pattern===3 && <>
          <path d="M53 38q7-13 14 0q-1 4-7 2q-6 2-7-2"/>
          <circle cx="54" cy="30" r="2.6"/><circle cx="60" cy="27" r="2.6"/><circle cx="66" cy="30" r="2.6"/>
        </>}
      </g>
      {count>=2 && <g>
        <rect x="10" y="57" width="13" height="15" rx="4" fill={highlight(2,'#485182')}/>
        <path d="M13 55h8" stroke="#654031" strokeWidth="5"/>
      </g>}
      {count>=4 && <g className="mill-gear" fill="#e0a446" stroke="#986032">
        <circle cx="94" cy="64" r="14" strokeWidth="6" strokeDasharray="7 4"/>
        <circle cx="94" cy="64" r="10" fill={highlight(4,'#ffcf63')}/>
        <circle cx="94" cy="64" r="4" fill="#8f492d"/>
      </g>}
      {count>=6 && <g>
        <rect x="2" y="82" width="17" height="19" rx="5" fill={highlight(6,'#ec625c')}/>
        <path d="M1 82h19M1 100h19" stroke="#965b34" strokeWidth="5"/>
        <path d="M6 89l10-2M5 95l10-2" stroke="#ffbbb1" strokeWidth="2"/>
      </g>}
    </g>
  </svg>;
}

export function Bird() {
  return <svg className="mill-bird" aria-hidden="true" viewBox="0 0 76 60">
    <path fill="#fff7ca" stroke="#ac6c42" strokeWidth="2" strokeLinejoin="round"
      d="M3 15l28 10L24 2l22 18L62 5l12 8-11 2-9 31-17-2L19 56l5-21Z"/>
    <path fill="#ffab51" d="M59 11l3-5 11 7Z"/>
    <path fill="#f4c982" d="M3 15l38 25-16-5zm28 10 14-5-2 22z"/>
    <path fill="#fff" d="M31 25L25 4l18 15zm13 15 17-25-8 29Z"/>
    <circle fill="#653331" cx="58" cy="16" r="2"/>
  </svg>;
}
