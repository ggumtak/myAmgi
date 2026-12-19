import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ToastProvider } from '../ui/Toast';
import { Exam } from './Exam';
import type { Level } from './settings';

function renderExam(level: Level, today = '2026-12-19', examDate = '2027-07-04') {
  return renderToStaticMarkup(
    <ToastProvider><Exam level={level} today={today} examDate={examDate} /></ToastProvider>
  ).replace(/<[^>]+>/g, '');
}

describe('JLPT exam information', () => {
  it('distinguishes the N3 pass rule, personal safety target and timed blocks', () => {
    const text = renderExam('N3');
    expect(text).toContain('총점 180점 중 95점 이상');
    expect(text).toContain('언어지식, 독해, 청해에서 각각 60점 중 19점 이상');
    expect(text).toContain('내 안정권 목표총점 130점 이상 · 각 영역 40점 이상');
    expect(text).toContain('문자·어휘30분문법·독해70분청해40분');
  });

  it('changes the scoring sections and time blocks independently when switching levels', () => {
    const n4 = renderExam('N4');
    expect(n4).toContain('언어지식·독해는 120점 중 38점 이상');
    expect(n4).toContain('문자·어휘25분문법·독해55분청해35분');
    expect(n4).toContain('언어지식·독해 80점 이상 · 청해 40점 이상');
    expect(renderExam('N1')).toContain('총점 130점 이상 · 각 영역 40점 이상');
    expect(renderExam('N5')).toContain('청해 40점 이상');
    const n2 = renderExam('N2');
    expect(n2).toContain('총점 180점 중 90점 이상');
    expect(n2).toContain('언어지식·독해105분청해50분');
    expect(n2).toContain('각각 60점 중 19점 이상');
  });

  it('shows the provisional Korean reminder from March 1 for the July 2027 exam only', () => {
    expect(renderExam('N3', '2027-02-28')).not.toContain('접수 공지 확인');
    const march = renderExam('N3', '2027-03-01');
    expect(march).toContain('접수 공지 확인');
    expect(march).toContain('4월 초');
    expect(march).toContain('아직 정해지지 않았어요.');
    expect(renderExam('N3', '2027-07-05')).not.toContain('접수 공지 확인');
    expect(renderExam('N3', '2027-03-01', '2027-12-05')).not.toContain('접수 공지 확인');
  });
});
