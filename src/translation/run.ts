import type { UsageReport } from '../generation/llm.ts';
import type { ReportContext } from '../run-job.ts';
import {
  isTranslationLocale,
  parseTranslationSource,
  TRANSLATION_MAX_CHARS,
  type TranslationErrorCode,
} from './contract.ts';
import {
  applySegments,
  countTranslatableChars,
  extractSegments,
  validateTranslatedSegments,
} from './segments.ts';
import type { TranslationStore } from './store.ts';
import { buildTranslatedValues } from './text.ts';
import type { Translator } from './translate.ts';

/**
 * 번역 작업 하나 실행: 시작 → 중지 설정 확인 → 조각 만들기 → 번역 → 구조 검증 → 재조립 → 저장
 * - 실패는 사유 코드로 작업에 남기고, 사용량은 성공·실패 모두 기록
 * - 원문·번역 결과는 보고에 싣지 않음 (작업 id, 단계, 사유 코드만)
 */

export type TranslationRunOutcome = 'completed' | 'skipped' | 'stale' | TranslationErrorCode;

export interface TranslationRunDependencies {
  store: TranslationStore;
  translator: Translator;
  reportError: (error: unknown, context?: ReportContext) => void;
}

class TranslationStop extends Error {
  readonly code: TranslationErrorCode;

  constructor(code: TranslationErrorCode, reason: string) {
    super(reason);
    this.code = code;
  }
}

export const runTranslation = async (
  jobId: string,
  { store, translator, reportError }: TranslationRunDependencies,
): Promise<TranslationRunOutcome> => {
  const job = await store.claim(jobId);

  // 중복 호출이거나 이미 대체·시간 초과된 작업
  if (!job) {
    return 'skipped';
  }

  const usage: UsageReport = { tokens: 0, cost: 0 };

  try {
    if (await store.isPaused()) {
      throw new TranslationStop('service_paused', 'paused');
    }

    const source = parseTranslationSource(job.source);
    const { sourceLocale, targetLocale } = job;

    if (!source || !isTranslationLocale(sourceLocale) || !isTranslationLocale(targetLocale) || sourceLocale === targetLocale) {
      throw new TranslationStop('invalid_output', 'bad_job');
    }

    if (countTranslatableChars(source) > TRANSLATION_MAX_CHARS) {
      throw new TranslationStop('too_long', 'too_long');
    }

    const segments = extractSegments(source);

    if (segments.length === 0) {
      throw new TranslationStop('invalid_output', 'no_segments');
    }

    let translated;

    try {
      translated = await translator.translate({
        segments,
        sourceLocale,
        targetLocale,
        onUsage: (report) => {
          usage.tokens += report.tokens;
          usage.cost += report.cost;
        },
      });
    } catch (error) {
      reportError(error, { stage: 'translate', errorCode: 'llm_failed' });
      throw new TranslationStop('llm_failed', 'llm');
    }

    const check = validateTranslatedSegments(segments, translated);

    if (!check.ok) {
      throw new TranslationStop('invalid_output', check.reason);
    }

    const { content } = applySegments(source, translated);
    const values = buildTranslatedValues(content);

    if (!values) {
      throw new TranslationStop('invalid_output', 'no_title');
    }

    return await store.save(jobId, content, values, usage);
  } catch (error) {
    const stop =
      error instanceof TranslationStop ? error : new TranslationStop('llm_failed', 'unexpected');

    if (!(error instanceof TranslationStop)) {
      reportError(error, { stage: 'translation', errorCode: stop.code });
    } else if (stop.code === 'invalid_output') {
      // 구조가 어긋난 결과는 원인 파악용으로 사유만 남김 (번역 내용은 싣지 않음)
      reportError(new Error('번역 결과 구조 불일치'), {
        stage: 'validate',
        errorCode: stop.code,
        reason: stop.message,
      });
    }

    await store.fail(jobId, stop.code, usage);
    return stop.code;
  }
};
