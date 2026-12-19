import type { DeckTreeNode } from '../anki/decks';
import { useApp } from '../context/AppContext';
import { IconChevronRight } from '../ui';
import { PaceSummary } from './PaceSummary';
import { usePlan } from './usePlan';
import './jlpt.css';

export default function HomeCard({ day, tree }: { day: string; tree: DeckTreeNode }) {
  const { navigate } = useApp();
  const { plan } = usePlan(day, tree);
  if (!plan || !plan.daily.showHome) return null;
  return (
    <PaceSummary plan={plan} home>
      <button type="button" className="amgi-btn amgi-btn-blue" onClick={() => navigate('#/jlpt')}>
        오늘의 JLPT 시작하기 <IconChevronRight size={18} />
      </button>
    </PaceSummary>
  );
}
