import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { JSONContent } from './contract.ts';
import { runTranslation } from './run.ts';
import type { Segment } from './segments.ts';
import type { ClaimedTranslation, TranslationStore } from './store.ts';
import type { Translator } from './translate.ts';

const doc: JSONContent = {
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: '제목' }] },
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: '본문 ' },
        { type: 'text', text: 'npm i', marks: [{ type: 'code' }] },
      ],
    },
    { type: 'codeBlock', attrs: { language: 'ts' }, content: [{ type: 'text', text: 'const a = 1;' }] },
  ],
};

const job = (overrides: Partial<ClaimedTranslation> = {}): ClaimedTranslation => ({
  sourceLocale: 'ko',
  targetLocale: 'en',
  source: { content: doc },
  ...overrides,
});

const english = (segments: Segment[]) =>
  segments.map((segment) => ({
    id: segment.id,
    text: segment.id === 'b0' ? 'Title' : 'Body <c1/>',
  }));

const setup = ({
  claimed = job() as ClaimedTranslation | null,
  paused = false,
  translate = (segments: Segment[]) => Promise.resolve(english(segments)),
  saveOutcome = 'completed' as const,
} = {}) => {
  const calls = {
    saved: [] as { content: JSONContent; values: unknown; usage: unknown }[],
    failed: [] as { code: string; usage: unknown }[],
    reported: [] as Record<string, unknown>[],
    translated: 0,
  };
  const store: TranslationStore = {
    claim: async () => claimed,
    isPaused: async () => paused,
    save: async (_jobId, content, values, usage) => {
      calls.saved.push({ content, values, usage });
      return saveOutcome;
    },
    fail: async (_jobId, code, usage) => {
      calls.failed.push({ code, usage });
    },
  };
  const translator: Translator = {
    translate: async ({ segments, onUsage }) => {
      calls.translated += 1;
      await onUsage({ tokens: 1200, cost: 34 });
      return translate(segments);
    },
  };

  return {
    calls,
    run: () =>
      runTranslation('job-1', {
        store,
        translator,
        reportError: (_error, context) => calls.reported.push(context ?? {}),
      }),
  };
};

describe('runTranslation', () => {
  it('번역해 재조립하고 제목·slug·요약과 사용량을 저장', async () => {
    const { calls, run } = setup();

    assert.equal(await run(), 'completed');
    assert.equal(calls.saved.length, 1);
    assert.deepEqual(calls.saved[0].values, { title: 'Title', slug: 'title', excerpt: 'Body npm i' });
    assert.deepEqual(calls.saved[0].usage, { tokens: 1200, cost: 34 });
    // 인라인 코드와 코드 블록은 원문 그대로
    assert.deepEqual(calls.saved[0].content.content?.[1].content?.[1], {
      type: 'text',
      text: 'npm i',
      marks: [{ type: 'code' }],
    });
    assert.deepEqual(calls.saved[0].content.content?.[2], doc.content?.[2]);
  });

  it('이미 시작했거나 끝난 작업이면 아무것도 하지 않음', async () => {
    const { calls, run } = setup({ claimed: null });

    assert.equal(await run(), 'skipped');
    assert.equal(calls.translated, 0);
    assert.equal(calls.failed.length, 0);
  });

  it('AI 기능이 중지돼 있으면 번역하지 않고 service_paused', async () => {
    const { calls, run } = setup({ paused: true });

    assert.equal(await run(), 'service_paused');
    assert.equal(calls.translated, 0);
    assert.deepEqual(calls.failed, [{ code: 'service_paused', usage: { tokens: 0, cost: 0 } }]);
    assert.deepEqual(calls.reported, []);
  });

  it('태그가 어긋난 결과는 저장하지 않고 invalid_output (사용량은 기록)', async () => {
    const { calls, run } = setup({
      translate: async (segments) => segments.map((segment) => ({ id: segment.id, text: 'no tags' })),
    });

    assert.equal(await run(), 'invalid_output');
    assert.equal(calls.saved.length, 0);
    assert.deepEqual(calls.failed, [{ code: 'invalid_output', usage: { tokens: 1200, cost: 34 } }]);
    assert.equal(calls.reported[0].stage, 'validate');
  });

  it('번역 호출이 실패하면 llm_failed', async () => {
    const { calls, run } = setup({ translate: () => Promise.reject(new Error('overloaded')) });

    assert.equal(await run(), 'llm_failed');
    assert.equal(calls.failed[0].code, 'llm_failed');
    assert.equal(calls.reported[0].stage, 'translate');
  });

  it('원문 스냅숏이나 언어가 깨졌으면 번역하지 않음', async () => {
    for (const claimed of [job({ source: { content: 'x' } }), job({ targetLocale: 'ja' }), job({ targetLocale: 'ko' })]) {
      const { calls, run } = setup({ claimed });

      assert.equal(await run(), 'invalid_output');
      assert.equal(calls.translated, 0);
    }
  });

  it('글자 수 상한을 넘으면 too_long', async () => {
    const long = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '가'.repeat(30_001) }] }] };
    const { calls, run } = setup({ claimed: job({ source: { content: long } }) });

    assert.equal(await run(), 'too_long');
    assert.equal(calls.translated, 0);
  });

  it('저장 때 작업이 이미 끝났으면 stale 을 그대로 돌려줌', async () => {
    const { calls, run } = setup({ saveOutcome: 'stale' as never });

    assert.equal(await run(), 'stale');
    assert.equal(calls.failed.length, 0);
  });
});
