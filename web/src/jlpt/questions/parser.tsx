import { createElement, Fragment, type ReactNode } from 'react';
import { LEVELS, type Level } from '../settings';
import { isChoiceId, vocabularyTypes, type QuestionType } from './types';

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
  star?: number;
  order?: string[];
  passage?: string;
  blank?: number;
  blankCount?: number;
  basicId?: number;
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
      if (!close[1] && !['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'].includes(tag)) stack.push(child);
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
  const nodes = raw.includes('<') ? parse(raw) : undefined;
  const value = !nodes ? decode(raw) : nodes.length ? text(nodes) : decode(raw
    .replace(/<(script|style|rt)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/gi, '').replace(/<[^>]*>/g, ''));
  return value.replace(/\[[^\]]*\]/g, '').trim();
}

// Everything except these tags and marker classes stays outside React's element props.
function render(nodes: Element['children'], mode: 'front' | 'back' | 'ko' | 'full' = 'full', structured = false): ReactNode {
  const out: ReactNode[] = [];
  for (const node of nodes) {
    if (typeof node === 'string') {
      if (mode === 'ko' || /^[①-⑳]$/.test(node.trim())) continue;
      if (mode === 'front' && /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]/.test(node)) continue;
      if (node.trim() || out.length) out.push(node);
      continue;
    }
    const { tag, attrs, children } = node;
    if (!structured && !['div', 'span', 'ruby', 'rb', 'rt'].includes(tag)) continue;
    if (tag === 'br') { out.push(<br key={out.length} />); continue; }
    if (!['div', 'span', 'ruby', 'rb', 'rt', 'mark', 'section', 'p', 'ul', 'li', 'h1', 'h2', 'h3', 'strong', 'details', 'summary'].includes(tag)
      || 'hidden' in attrs || has(node, '_jb8') || has(node, '_jb1')) continue;
    if (has(node, '_jca') || has(node, '_jcb')) continue;
    const gloss = has(node, '_jcc') || attrs.lang?.toLowerCase().split('-')[0] === 'ko';
    if ((mode === 'front' || mode === 'back') && gloss) continue;
    if (mode === 'front' && tag === 'rt') continue;
    const inner = render(children, mode === 'ko' && gloss ? 'full' : mode, structured);
    if (!inner && !(tag === 'span' && mode !== 'ko' && (has(node, '_jc2') || has(node, '_je')))) continue;
    const key = out.length;
    if (mode !== 'front' && (tag === 'ruby' || tag === 'rb' || tag === 'rt')) {
      out.push(createElement(tag, { key }, inner));
    } else {
      const marker = tag === 'mark' || has(node, 'is-active') || has(node, 'star-piece') ? 'jlpt-q-highlight'
        : has(node, '_je') || has(node, '_jc2') ? 'jlpt-q-blank' : has(node, '_jcg') ? 'jlpt-q-target'
        : has(node, '_jch') ? 'jlpt-q-emphasis' : '';
      if (structured && ['section', 'div', 'p', 'li', 'h1', 'h2', 'h3'].includes(tag)) {
        out.push(<span className="jlpt-q-line" key={key}>{inner}</span>);
      } else out.push(marker ? <span key={key} className={marker}>{inner}</span> : <Fragment key={key}>{inner}</Fragment>);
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

export function recording(raw: string) {
  const nodes = parse(raw).filter(node => typeof node !== 'string' || node.trim());
  const item = nodes[0];
  if (nodes.length !== 1 || typeof item === 'string' || item.tag !== 'audio') return;
  return audioFile(item);
}

function audioFile(item: Element) {
  const file = item.attrs.src;
  if (file && /^[\p{L}\p{N}_-][\p{L}\p{N}_. -]{0,240}\.(mp3|m4a|aac|ogg|opus|wav)$/iu.test(file)) return file;
}

export function parseQuestion(noteId: number, fields: Record<string, string>): Question | null {
  const rawLevel = decode(fields.JLPT ?? '').trim();
  const rawType = decode(fields.QuestionType ?? '').trim();
  const level = LEVELS.find(value => value === rawLevel);
  const type = vocabularyTypes.find(value => value === rawType);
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

type Nodes = Element['children'];
function elements(nodes: Nodes): Element[] {
  return nodes.flatMap(n => typeof n === 'string' ? [] : [n, ...elements(n.children)]);
}
function contents(node: Element): string {
  return node.children.map(c => typeof c === 'string' ? c : contents(c)).join('');
}
function without(nodes: Nodes, skip: Set<Element>): Nodes {
  return nodes.filter(n => typeof n === 'string' || !skip.has(n))
    .map(n => typeof n === 'string' ? n : { ...n, children: without(n.children, skip) });
}

export function examples(raw: string) {
  const blocks = elements(parse(raw)).filter(n => n.tag === 'section' && has(n, 'audio-scope'));
  return blocks.flatMap(block => {
    const nodes = elements(block.children);
    const audio = nodes.filter(n => n.tag === 'audio');
    const file = audio.length === 1 && audioFile(audio[0]);
    // The pitch visualization is a second Japanese rendering of the same sentence.
    const jp = nodes.filter(n => n.attrs.lang === 'ja' && !has(n, '_jba') && !has(n, 'pitch'));
    const ko = nodes.filter(n => n.attrs.lang === 'ko' || has(n, '_j4h'));
    if (!file || jp.length !== 1 || ko.length !== 1) return [];
    const sentence = render(jp[0].children);
    const translation = render(ko[0].children);
    return sentence && translation ? [{ file, sentence, translation }] : [];
  });
}

export function detailGlyphs(raw: string) {
  return elements(parse(raw)).flatMap(n => {
    const value = n.attrs['data-kanji-character']?.normalize('NFKC');
    return n.tag === 'article' && value && /^\p{Unified_Ideograph}$/u.test(value) ? [value] : [];
  });
}

export function basicContent(raw: string) {
  return render(parse(raw), 'full', true);
}

export function parseGrammar(noteId: number, level: Level, type: QuestionType, fields: Record<string, string>,
  passage?: string): Question | null {
  const front = parse(fields.FrontHTML);
  const back = parse(fields.BackHTML);
  const f = elements(front);
  const b = elements(back);
  const arrangement = type === 'sentence_arrangement';
  const lists = f.filter(n => n.attrs['data-grammar-shuffle']);
  const list = lists[0];
  if (!back.length || lists.length !== 1 || list.attrs['data-grammar-shuffle'] !== (arrangement ? 'arrangement' : 'choices')
    || f.some(n => has(n, 'is-correct') || 'data-correct-choice-ids' in n.attrs)) return null;
  const options = list.children.filter((n): n is Element => typeof n !== 'string');
  const ids = options.map(n => n.attrs['data-choice-id']);
  const pattern = arrangement ? /^segment-[0-9]+$/ : /^choice-[0-9]+$/;
  if (options.length !== 4 || new Set(ids).size !== 4 || ids.some(id => !pattern.test(id) || !isChoiceId(id))
    || f.filter(n => 'data-choice-id' in n.attrs).length !== 4) return null;
  const instruction = f.find(n => has(n, '_jc5'));
  const skip = new Set([list]);
  if (instruction) skip.add(instruction);
  const prompt = render(without(front, skip), 'front', true);
  if (!prompt) return null;
  const extra: Partial<Question> = {};
  const units = new Set([...f, ...b].map(n => n.attrs['data-shuffle-unit-id']).filter(Boolean));
  if (units.size > 1) return null;
  const answers = new Map<string, Element>();
  let correctId: string;
  const omit = new Set<Element>();
  if (arrangement) {
    const slots = f.filter(n => has(n, '_je') || 'data-slot' in n.attrs || has(n, 'slot'));
    const stars = slots.map(n => contents(n).trim());
    const star = stars.indexOf('★');
    const keys = b.filter(n => 'data-correct-choice-ids' in n.attrs);
    const order = keys[0]?.attrs['data-correct-choice-ids'].split(',').map(s => s.trim()) ?? [];
    if (slots.length !== 4 || star < 0 || stars.filter(Boolean).length !== 1 || keys.length !== 1
      || order.length !== 4 || new Set(order).size !== 4 || order.some(id => !ids.includes(id))) return null;
    extra.order = order;
    extra.star = star;
    correctId = order[star];
  } else {
    const marked = b.filter(n => has(n, 'is-correct'));
    const answerItems = b.filter(n => 'data-choice-id' in n.attrs);
    if (marked.length !== 1 || answerItems.length !== 4 || !answerItems.includes(marked[0])) return null;
    for (const n of answerItems) {
      const id = n.attrs['data-choice-id'];
      if (n.tag !== 'li' || !ids.includes(id) || answers.has(id)) return null;
      answers.set(id, n);
      omit.add(n);
    }
    correctId = marked[0].attrs['data-choice-id'];
    if (type === 'passage_blank') {
      const active = f.filter(n => has(n, 'is-active'));
      if (!passage || active.length !== 1) return null;
      const blanks = f.filter(n => has(n, '_jat') || has(n, 'blank') || 'data-blank' in n.attrs);
      const index = blanks.indexOf(active[0]);
      if (index < 0 || ![4, 5].includes(blanks.length)) return null;
      const numbers = blanks.map(n => Number(contents(n).normalize('NFKC').match(/\d+/)?.[0]));
      if (numbers.some((n, i) => !Number.isSafeInteger(n) || n < 1 || n !== numbers[0] + i)) return null;
      extra.passage = passage;
      extra.blank = index + 1;
      extra.blankCount = blanks.length;
    }
  }
  const choices: Question['choices'] = [];
  for (const [i, n] of options.entries()) {
    const id = ids[i];
    const text = render(n.children, 'front');
    if (!text || (!arrangement && n.tag !== 'li') || n.children.some(nestedChoice)) return null;
    const answer = answers.get(id);
    const detail = answer && elements(answer.children).find(c => has(c, '_j1d') || has(c, '_jay'));
    choices.push({ id, front: text, ruby: text, ko: null,
      explanation: answer ? render(detail?.children ?? answer.children, 'full', true) : null });
  }
  return { noteId, level, type, prompt, promptRuby: prompt, promptKo: null, choices, correctId,
    instruction: instruction && render(instruction.children), explanation: render(without(back, omit), 'full', true),
    answerRuby: null, answerKo: null, ...extra };
}
