import { host } from '../host';
import { useToast } from '../ui/Toast';
import type { Level } from './settings';

// Answer time excludes instructions. Timed blocks and scoring sections differ.
export const exams: Record<Level, { pass: number; minutes: [number, number] | [number, number, number] }> = {
  N5: { pass: 80, minutes: [20, 40, 30] },
  N4: { pass: 90, minutes: [25, 55, 35] },
  N3: { pass: 95, minutes: [30, 70, 40] },
  N2: { pass: 90, minutes: [105, 50] },
  N1: { pass: 100, minutes: [110, 55] },
};

interface ExamProps {
  level: Level;
  today: string;
  examDate: string;
  onStart?: () => void;
}

export function Exam({ level, today, examDate, onStart }: ExamProps) {
  const { showToast } = useToast();
  const { pass, minutes } = exams[level];
  const blocks = minutes.length === 2 ? ['언어지식·독해', '청해'] : ['문자·어휘', '문법·독해', '청해'];
  const remind = examDate.startsWith('2027-07-') && today >= '2027-03-01' && today <= examDate;

  async function openRegistration() {
    try {
      await host.platformOpenExternal('https://www.jlpt.or.kr');
    } catch {
      showToast('JLPT 홈페이지를 열지 못했어요.', 'error');
    }
  }

  return (
    <div className="jlpt-section">
      {onStart && (
        <section className="amgi-card jlpt-card">
          <h2 className="jlpt-title">어휘 문제</h2>
          <div>한 문제씩 해설을 보거나, 시간을 재고 한 세트를 풀어 보세요.</div>
          <button type="button" className="amgi-btn amgi-btn-blue" onClick={onStart}>어휘 문제 풀기</button>
        </section>
      )}
      {remind && (
        <section className="amgi-card jlpt-card">
          <h2 className="jlpt-title">7월 시험 접수를 확인해 보세요</h2>
          <div>한국에서는 보통 4월 초에 접수가 시작돼요. 2027년 접수일은 2026년 12월 기준 아직 정해지지 않았어요.</div>
          <button type="button" className="amgi-btn amgi-btn-secondary" onClick={openRegistration}>
            접수 공지 확인
          </button>
        </section>
      )}
      <section className="amgi-card jlpt-card">
        <h2 className="jlpt-title">{level} 합격 기준</h2>
        <strong>총점 180점 중 {pass}점 이상</strong>
        <div>{level === 'N4' || level === 'N5'
          ? '언어지식·독해는 120점 중 38점 이상, 청해는 60점 중 19점 이상이어야 해요.'
          : '언어지식, 독해, 청해에서 각각 60점 중 19점 이상을 받아야 해요.'}</div>
        {level === 'N3' && (
          <div>
            <strong>내 안정권 목표</strong>
            <div>총점 130점 이상 · 각 영역 40점 이상</div>
          </div>
        )}
      </section>
      <section className="amgi-card jlpt-card">
        <h2 className="jlpt-title">과목별 풀이 시간</h2>
        {blocks.map((block, index) => (
          <div className="jlpt-line" key={block}>
            <span>{block}</span>
            <strong>{minutes[index]}분</strong>
          </div>
        ))}
      </section>
      <section className="amgi-card jlpt-card">
        <h2 className="jlpt-title">모의고사 결과</h2>
        <div className="jlpt-muted">모의고사 기록은 앞으로 추가될 예정이에요.</div>
      </section>
    </div>
  );
}
