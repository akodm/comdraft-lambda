import type { Context } from 'aws-lambda';
import { loadTranslationConfig } from '../config.ts';
import { getDatabase } from '../db.ts';
import { getFederatedAnthropicClient } from '../generation/federated-client.ts';
import { createAnthropicLlm } from '../generation/llm.ts';
import { createReporter, flushObservability, initObservability } from '../observability.ts';
import { parseTranslationRequest } from './contract.ts';
import { runTranslation, type TranslationRunOutcome } from './run.ts';
import { createTranslationStore } from './store.ts';
import { createClaudeTranslator } from './translate.ts';

// 콜드 스타트에 한 번 (SENTRY_DSN 이 없으면 꺼짐)
initObservability();

/**
 * 번역 함수 진입점: API Gateway(REST, IAM 인증) POST /translations 가 비동기(Event)로 호출
 * - 요청 본문: { jobId } 만 (원문은 작업 행의 스냅숏에서 읽음)
 * - 결과는 DB 작업 행으로만 알림 (comdraft 화면이 상태를 다시 읽음)
 * - 원문·번역 결과는 로그·보고에 싣지 않음 (CloudWatch Logs 미사용)
 */
export const handler = async (
  event: unknown,
  context: Context,
): Promise<{ outcome: TranslationRunOutcome | 'invalid_request' }> => {
  const request = parseTranslationRequest(event);

  if (!request) {
    return { outcome: 'invalid_request' };
  }

  const reportError = createReporter({ kind: 'translation', jobId: request.jobId });

  try {
    const config = loadTranslationConfig();
    const llm = createAnthropicLlm(getFederatedAnthropicClient(config), {
      remainingTimeMs: () => context.getRemainingTimeInMillis(),
    });

    const outcome = await runTranslation(request.jobId, {
      store: createTranslationStore(getDatabase(config.databaseUrl)),
      translator: createClaudeTranslator({ llm }),
      reportError,
    });

    return { outcome };
  } catch (error) {
    // runTranslation 밖에서 난 오류 (설정 누락, DB 연결, 실패 기록 자체의 실패): 작업은 comdraft 가 시간 초과로 정리
    reportError(error, { stage: 'handler' });
    throw error;
  } finally {
    await flushObservability();
  }
};
