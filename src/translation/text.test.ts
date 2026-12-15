import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildTranslatedValues, createPostSlug } from './text.ts';

// comdraft lib/translation/values.test.ts 와 같은 입력·출력
describe('buildTranslatedValues', () => {
  it('첫 제목에서 제목·slug, 문단에서 요약', () => {
    assert.deepEqual(
      buildTranslatedValues({
        type: 'doc',
        content: [
          { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Hello  World!' }] },
          { type: 'paragraph', content: [{ type: 'text', text: 'First   line.' }] },
        ],
      }),
      { title: 'Hello World!', slug: 'hello-world', excerpt: 'First line.' },
    );
  });

  it('글자가 없으면 null', () => {
    assert.equal(buildTranslatedValues({ type: 'doc', content: [] }), null);
  });
});

describe('createPostSlug (comdraft lib/posts/post-path.test.ts 와 같은 규칙)', () => {
  it('글자·숫자 외는 하이픈 하나, 앞뒤 하이픈 제거, 60자 제한', () => {
    assert.equal(createPostSlug('  Next.js 16 — App Router!  '), 'next-js-16-app-router');
    assert.equal(createPostSlug('한글 제목 테스트'), '한글-제목-테스트');
    assert.equal(createPostSlug('!!!'), '');
    assert.equal(Array.from(createPostSlug('가'.repeat(80))).length, 60);
  });
});
