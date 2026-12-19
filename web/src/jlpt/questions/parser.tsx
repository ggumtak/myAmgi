import { createElement, Fragment, type ReactNode } from 'react';
import { LEVELS, type Level } from '../settings';
import { isChoiceId, questionTypes, type QuestionType } from './types';

export interface Question {
  noteId: number;
  level: Level;
  type: QuestionType;
  instruction: ReactNode;
  prompt: ReactNode;
  promptRuby: ReactNode;
  promptKo: ReactNode;
  choices: { id: string; front: ReactNode; ruby: ReactNode; ko: ReactNode; explanation: ReactNode }[];
  correctId: string;
  explanation: ReactNode;
  answerRuby: ReactNode;
  answerKo: ReactNode;
  audio?: string;
}

interface Element {
  tag: string;
  attrs: Record<string, string>;
  children: (Element | string)[];
}

const entities: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0',
};

function decode(text: string) {
  return text.replace(/&(#[xX][\da-fA-F]+|#\d+|[a-z]+);/g, (raw, key: string) => {
    if (!key.startsWith('#')) return Object.hasOwn(entities, key) ? entities[key] : raw;
    const n = Number(key.slice(1).replace(/^x/i, '0x'));
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '';
  }).replace(/[\u200b\u2063\ufeff]/g, '');
}

// Parse into inert data only. Neither parsing nor rendering may load URLs from note markup.
function parse(raw = ''): Element['children'] {
  if (raw.length > 65536) return [];
  const root: Element = { tag: '', attrs: {}, children: [] };
  const stack = [root];
  const token = /[^<]+|<!--[\s\S]*?-->|<(\/?)([a-z][\w:-]*)/iy;
  const attr = /\s+([a-z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+)))?/iy;
  const end = /\s*(\/?)>/y;
  let pos = 0;
  while (pos < raw.length) {
    token.lastIndex = pos;
    const part = token.exec(raw);
    if (!part) return [];
    pos = token.lastIndex;
    const parent = stack[stack.length - 1];
    if (part[0].startsWith('<!--')) continue;
    if (!part[2]) {
      const text = decode(part[0]);
      if (text) parent.children.push(text);
      continue;
    }
    const tag = part[2].toLowerCase();
    const attrs: Record<string, string> = Object.create(null);
    if (!part[1]) {
      attr.lastIndex = pos;
      for (let match = attr.exec(raw); match; match = attr.exec(raw)) {
        const key = match[1].toLowerCase();
        if (key in attrs) return [];
        attrs[key] = decode(match[2] ?? match[3] ?? match[4] ?? '');
        pos = attr.lastIndex;
      }
    }
    end.lastIndex = pos;
    const close = end.exec(raw);
    if (!close) return [];
    pos = end.lastIndex;
    if (part[1]) {
      if (tag !== parent.tag || close[1]) return [];
      stack.pop();
    } else {
      const child: Element = { tag, attrs, children: [] };
      parent.children.push(child);
      if (!close[1] && !['br', 'img', 'hr', 'source', 'input', 'link', 'meta'].includes(tag)) stack.push(child);
      if (stack.length > 32) return [];
    }
  }
  return stack.length === 1 ? root.children : [];
}

function has(node: Element, name: string) {
  return node.attrs.class?.split(/\s+/).includes(name) ?? false;
}

// Keep visible editor text only, without rendering any markup or ruby annotations.
export function noteText(raw: string): string {
  function text(nodes: Element['children']): string {
    return nodes.map(node => {
      if (typeof node === 'string') return node;
      if ('hidden' in node.attrs) return '';
      return ['div', 'p', 'font', 'span', 'ruby', 'rb', 'b', 'strong', 'i', 'em', 'u', 's', 'strike'].includes(node.tag)
        ? text(node.children) : '';
    }).join('');
  }
  const value = raw.includes('<') ? text(parse(raw)) : decode(raw);
  return value.replace(/\[[^\]]*\]/g, '').trim();
}

// Everything except these tags and marker classes stays outside React's element props.
function render(nodes: Element['children'], mode: 'front' | 'back' | 'ko' | 'full' = 'full'): ReactNode {
  const out: ReactNode[] = [];
  for (const node of nodes) {
    if (typeof node === 'string') {
      if (mode === 'ko' || /^[①-⑳]$/.test(node.trim())) continue;
      if (mode === 'front' && /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]/.test(node)) continue;
      if (node.trim() || out.length) out.push(node);
      continue;
    }
    const { tag, attrs, children } = node;
    if (!['div', 'span', 'ruby', 'rb', 'rt'].includes(tag)) continue;
    if (has(node, '_jca') || has(node, '_jcb')) continue;
    const gloss = has(node, '_jcc') || attrs.lang?.toLowerCase().split('-')[0] === 'ko';
    if ((mode === 'front' || mode === 'back') && gloss) continue;
    if (mode === 'front' && tag === 'rt') continue;
    const inner = render(children, mode === 'ko' && gloss ? 'full' : mode);
    if (!inner && !(tag === 'span' && mode !== 'ko' && has(node, '_jc2'))) continue;
    const key = out.length;
    if (mode !== 'front' && (tag === 'ruby' || tag === 'rb' || tag === 'rt')) {
      out.push(createElement(tag, { key }, inner));
    } else {
      const marker = has(node, '_jc2') ? 'jlpt-q-blank' : has(node, '_jcg') ? 'jlpt-q-target'
        : has(node, '_jch') ? 'jlpt-q-emphasis' : '';
      out.push(marker ? <span key={key} className={marker}>{inner}</span> : <Fragment key={key}>{inner}</Fragment>);
    }
  }
  return out.length ? out : null;
}

function nestedChoice(node: Element | string): boolean {
  return typeof node !== 'string' && (
    node.tag === 'li' || node.tag === 'ol' || has(node, 'is-correct') || node.children.some(nestedChoice)
  );
}

function choices(nodes: Element['children'], side: 'front' | 'back' | 'explanation') {
  const lists = nodes.filter((n): n is Element => typeof n !== 'string' && n.tag === 'ol');
  if (lists.length !== 1) return null;
  const [list] = lists;
  if (side !== 'explanation') {
    const declared = list.attrs['data-shuffle-side'];
    if ((declared && declared !== side) || has(list, 'is-correct')) return null;
    if (nodes.some(n => n !== list && (typeof n !== 'string' || n.trim()))) return null;
  }
  const items = new Map<string, Element>();
  for (const item of list.children) {
    if (typeof item === 'string' && !item.trim()) continue;
    if (typeof item === 'string' || item.tag !== 'li' || item.children.some(nestedChoice)) return null;
    const id = item.attrs['data-choice-id'];
    if (!isChoiceId(id) || items.has(id)) return null;
    items.set(id, item);
  }
  return { items, unit: list.attrs['data-shuffle-unit-id'] };
}

function recording(raw: string) {
  const nodes = parse(raw).filter(node => typeof node !== 'string' || node.trim());
  const item = nodes[0];
  if (nodes.length !== 1 || typeof item === 'string' || item.tag !== 'audio') return;
  const file = item.attrs.src;
  if (file && /^[\p{L}\p{N}_-][\p{L}\p{N}_. -]{0,240}\.(mp3|m4a|aac|ogg|opus|wav)$/iu.test(file)) return file;
}

export function parseQuestion(noteId: number, fields: Record<string, string>): Question | null {
  const rawLevel = decode(fields.JLPT ?? '').trim();
  const rawType = decode(fields.QuestionType ?? '').trim();
  const level = LEVELS.find(value => value === rawLevel);
  const type = questionTypes.find(value => value === rawType);
  if (!level || !type) return null;
  const prompt = render(parse(fields.PromptJP), 'front');
  const front = choices(parse(fields.ChoicesHTML), 'front');
  const back = choices(parse(fields.ChoicesRubyHTML), 'back');
  if (!prompt || !front || !back || front.items.size < 2 || front.items.size !== back.items.size) return null;
  if (front.unit && back.unit && front.unit !== back.unit) return null;
  const correct = [...back.items].filter(([, item]) => has(item, 'is-correct'));
  if (correct.length !== 1) return null;
  let explanation = parse(fields.ExplanationRubyHTML);
  const details = choices(explanation, 'explanation');
  const unit = front.unit || back.unit;
  if (unit && details?.unit && unit !== details.unit) explanation = [];
  const options: Question['choices'] = [];
  for (const [id, item] of front.items) {
    const answer = back.items.get(id);
    const text = render(item.children, 'front');
    if (!text || !answer || has(item, 'is-correct')) return null;
    options.push({
      id, front: text, ruby: render(answer.children, 'back') ?? text, ko: render(answer.children, 'ko'),
      explanation: explanation.length ? render(details?.items.get(id)?.children ?? []) : null,
    });
  }
  return {
    noteId, level, type, prompt, choices: options, correctId: correct[0][0],
    instruction: render(parse(fields.Instruction)), promptRuby: render(parse(fields.PromptRuby)) ?? prompt,
    promptKo: render(parse(fields.PromptKORuby)), answerRuby: render(parse(fields.AnswerRuby)),
    answerKo: render(parse(fields.AnswerKORuby)), explanation: render(explanation),
    audio: recording(fields.AnswerAudio),
  };
}
