import { useState } from 'react';
import type GameView from '../src/game/world/View';
import { createRoot } from 'react-dom/client';
import 'pretendard/dist/web/variable/pretendardvariable.css';
import '../src/styles/main.css';
import { IconMoon, IconSun } from '../src/ui/Icons';
import type { Report } from '../src/game/world/visual/lifecycle';

const query = new URLSearchParams(location.search);
const initial = query.get('theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
const root = createRoot(document.getElementById('root')!);
const records: Report[] = [];
let sequence = 0;

function collect(record: Report) {
  records.push(record);
}

function Room({ View }: { View: typeof GameView }) {
  const [night, toggle] = useState(initial === 'dark');
  document.documentElement.dataset.theme = night ? 'dark' : 'light';
  return <View theme={night ? 'dark' : 'light'} illustrated={query.has('flat')}
      constrained={query.has('low') || undefined} report={collect}
      toolbar={<button type="button" className="amgi-btn amgi-btn-icon"
        aria-label={night ? '밝은 테마' : '어두운 테마'} onClick={() => toggle(!night)}>
        {night ? <IconSun size={22}/> : <IconMoon size={22}/>}
      </button>} />;
}

const proof = {
  records, start: 0,
  async enter() {
    const token = ++sequence;
    records.length = 0;
    proof.start = performance.now();
    root.render(<p role="status">책방을 여는 중…</p>);
    const { default: View } = await import('../src/game/world/View');
    if (token === sequence) root.render(<Room key={token} View={View} />);
  },
  leave() { sequence++; root.render(null); },
};

Object.assign(window, { roomProof: proof });
if (!query.has('manual')) proof.enter();
