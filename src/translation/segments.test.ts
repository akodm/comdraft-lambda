import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { JSONContent } from './contract.ts';
import {
  applySegments,
  countTranslatableChars,
  extractSegments,
  validateTranslatedSegments,
  type Segment,
} from './segments.ts';

// comdraft lib/translation/segments.test.ts 와 같은 입력·출력 (규칙이 바뀌면 양쪽 표를 함께 고침)

const text = (value: string, marks?: JSONContent['marks']): JSONContent =>
  marks ? { type: 'text', text: value, marks } : { type: 'text', text: value };
const p = (...content: JSONContent[]): JSONContent => ({ type: 'paragraph', content });
const h = (level: number, value: string): JSONContent => ({
  type: 'heading',
  attrs: { level },
  content: [text(value)],
});
const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content });
const bold = [{ type: 'bold' }];
const code = [{ type: 'code' }];
const link = (href: string) => [{ type: 'link', attrs: { href } }];
const codeBlock = (value: string): JSONContent => ({
  type: 'codeBlock',
  attrs: { language: 'ts' },
  content: [text(value)],
});
const image: JSONContent = {
  type: 'image',
  attrs: { src: 'https://x.supabase.co/a.png', alt: '그림', width: null, height: null },
};
const br: JSONContent = { type: 'hardBreak' };

const sample = doc(
  h(1, '제목입니다'),
  p(
    text('안녕 '),
    text('굵게', bold),
    text(' 그리고 '),
    text('링크', link('https://example.com')),
    text(' 와 '),
    text('npm i', code),
    text(' 끝'),
  ),
  codeBlock('const a = 1 < 2;'),
  image,
  { type: 'bulletList', content: [{ type: 'listItem', content: [p(text('항목'), br, text('다음 줄'))] }] },
  { type: 'blockquote', content: [p(text('a < b & c > d'))] },
  p(text('x', code)),
  p(),
);

const translate = (segments: Segment[], map: Record<string, string>) =>
  segments.map((segment) => ({ id: segment.id, text: map[segment.id] ?? segment.text }));

describe('extractSegments', () => {
  it('글자 블록마다 조각, 코드 블록·이미지·코드만 있는 블록은 건너뜀', () => {
    assert.deepEqual(extractSegments({ content: sample }), [
      { id: 'b0', text: '제목입니다' },
      { id: 'b1', text: '안녕 <m1>굵게</m1> 그리고 <m2>링크</m2> 와 <c1/> 끝' },
      { id: 'b2', text: '항목<br/>다음 줄' },
      { id: 'b3', text: 'a &lt; b &amp; c &gt; d' },
    ]);
  });

  it('인라인 코드 내용과 링크 주소는 조각에 넣지 않음', () => {
    const joined = extractSegments({ content: sample }).map((segment) => segment.text).join('\n');

    assert.ok(!joined.includes('npm i'));
    assert.ok(!joined.includes('example.com'));
  });
});

describe('countTranslatableChars', () => {
  it('코드 블록·인라인 코드·태그를 세지 않음', () => {
    assert.equal(countTranslatableChars({ content: doc(p(text('가나'), text('npm', code)), codeBlock('abc')) }), 2);
  });
});

describe('applySegments', () => {
  it('조각을 그대로 돌려주면 원문과 같은 문서', () => {
    const source = { content: sample };

    assert.deepEqual(applySegments(source, extractSegments(source)), source);
  });

  it('태그 순서를 바꿔도 서식·링크 주소·인라인 코드는 원문 그대로', () => {
    const source = { content: sample };
    const result = applySegments(
      source,
      translate(extractSegments(source), { b0: 'Title', b1: 'Hi, <c1/> and <m2>link</m2> then <m1>bold</m1>' }),
    );

    assert.deepEqual(result.content.content?.[0], h(1, 'Title'));
    assert.deepEqual(
      result.content.content?.[1],
      p(
        text('Hi, '),
        text('npm i', code),
        text(' and '),
        text('link', link('https://example.com')),
        text(' then '),
        text('bold', bold),
      ),
    );
    assert.deepEqual(result.content.content?.[2], codeBlock('const a = 1 < 2;'));
    assert.deepEqual(result.content.content?.[3], image);
  });

  it('엔티티를 되돌리고 빈 서식은 노드를 만들지 않음', () => {
    const source = { content: doc(p(text('a < b'), text('x', bold))) };

    assert.deepEqual(applySegments(source, [{ id: 'b0', text: 'c &lt; d &amp; e<m1></m1>' }]).content, doc(p(text('c < d & e'))));
  });

  it('원문 문서를 바꾸지 않음', () => {
    const content = doc(p(text('가')));
    const before = structuredClone(content);

    applySegments({ content }, [{ id: 'b0', text: 'A' }]);
    assert.deepEqual(content, before);
  });
});

describe('validateTranslatedSegments', () => {
  const source = extractSegments({ content: sample });
  const valid = translate(source, {
    b0: 'Title',
    b1: '<m2>link</m2> <m1>bold</m1> <c1/> hi',
    b2: 'item<br/>next',
    b3: 'a &lt; b',
  });

  it('태그 종류·개수가 같으면 통과 (순서 무관)', () => {
    assert.deepEqual(validateTranslatedSegments(source, valid), { ok: true });
  });

  const invalid: [string, Record<string, string>][] = [
    ['서식 태그 누락', { b1: 'link bold <c1/>' }],
    ['없는 서식 태그', { b1: '<m1>a</m1><m2>b</m2><m9>c</m9><c1/>' }],
    ['인라인 코드 자리 누락', { b1: '<m1>a</m1><m2>b</m2>' }],
    ['인라인 코드 자리 중복', { b1: '<m1>a</m1><m2>b</m2><c1/><c1/>' }],
    ['중첩', { b1: '<m1>a<m2>b</m2></m1><c1/>' }],
    ['닫지 않은 태그', { b1: '<m1>a<m2>b</m2><c1/>' }],
    ['알 수 없는 태그', { b0: '<a href="https://evil.example">Title</a>' }],
    ['줄바꿈 개수가 다름', { b2: 'item next' }],
    ['제목 조각에 태그 추가', { b0: '<m1>Title</m1>' }],
  ];

  for (const [name, map] of invalid) {
    it(`${name} → 실패`, () => {
      assert.equal(validateTranslatedSegments(source, translate(valid, map)).ok, false);
    });
  }

  it('조각 id 가 빠지거나 더해지면 실패', () => {
    assert.equal(validateTranslatedSegments(source, valid.slice(1)).ok, false);
    assert.equal(validateTranslatedSegments(source, [...valid, { id: 'b9', text: 'x' }]).ok, false);
  });

  it('태그가 아닌 < 는 허용 (글자로 남음)', () => {
    assert.deepEqual(validateTranslatedSegments(source, translate(valid, { b3: 'a < b' })), { ok: true });
  });
});
