import type { Database } from '../db.ts';
import type { UsageReport } from '../generation/llm.ts';
import type { JSONContent, TranslationErrorCode } from './contract.ts';

/**
 * 번역 작업(comdraft.post_translation_job)과 AI 번역 행(comdraft.post_translation) 읽고 쓰기
 * - 번역 전용 계정 comdraft_translation (infra/translation-db-role.sql) 으로 접속: 새 칸을 읽거나 쓰면 거기에도 권한을 더함
 * - comdraft 의 lib/translation/store.ts 와 같은 규칙: 조건부 UPDATE 로만 바꾸고, 이미 끝난 작업은 건드리지 않음
 * - 번역 행 쓰기는 DB 정책(RLS)이 한 번 더 막음: machine 행만, 그 언어의 running 작업이 있을 때만
 */

export interface ClaimedTranslation {
  sourceLocale: unknown;
  targetLocale: unknown;
  source: unknown;
}

// 저장 결과: 작업이 이미 끝났으면 stale (대체·시간 초과), 원문이 다시 게시됐으면 source_changed
export type SaveTranslationOutcome = 'completed' | 'stale' | 'source_changed';

export interface TranslatedValues {
  title: string;
  slug: string;
  excerpt: string;
}

export interface TranslationStore {
  // queued → running (이미 시작했거나 끝난 작업이면 null)
  claim: (jobId: string) => Promise<ClaimedTranslation | null>;
  // AI 기능 중지 설정 (설정 행이 없거나 깨졌으면 중지가 아님)
  isPaused: () => Promise<boolean>;
  save: (
    jobId: string,
    content: JSONContent,
    values: TranslatedValues,
    usage: UsageReport,
  ) => Promise<SaveTranslationOutcome>;
  // 아직 끝나지 않은 작업만 실패로 (사용량도 함께 기록)
  fail: (jobId: string, code: TranslationErrorCode, usage: UsageReport) => Promise<void>;
}

export const createTranslationStore = (sql: Database): TranslationStore => ({
  claim: async (jobId) => {
    const [row] = await sql<{ source_locale: string; target_locale: string; source: unknown }[]>`
      update comdraft.post_translation_job
      set status = 'running', started_at = now()
      where id = ${jobId} and status = 'queued'
      returning source_locale, target_locale, source
    `;

    return row
      ? { sourceLocale: row.source_locale, targetLocale: row.target_locale, source: row.source }
      : null;
  },

  isPaused: async () => {
    const [row] = await sql<{ paused: boolean }[]>`
      select (value ->> 'paused' = 'true') as paused
      from comdraft.service_setting
      where key = 'ai_generation' and jsonb_typeof(value) = 'object'
    `;

    return row?.paused === true;
  },

  save: (jobId, content, values, usage) =>
    sql.begin(async (tx) => {
      // 작업을 잠그고, 원문이 작업을 만들 때와 같은지 DB 안에서 비교 (시각 정밀도를 JS 로 옮기지 않음)
      const [job] = await tx<{ post_id: string; target_locale: string; same_source: boolean }[]>`
        select j.post_id, j.target_locale,
          coalesce(p.updated_at = j.source_updated_at, false) as same_source
        from comdraft.post_translation_job j
        left join comdraft.post p on p.id = j.post_id
        where j.id = ${jobId} and j.status = 'running'
        for update of j
      `;

      if (!job) {
        return 'stale';
      }

      const finish = (status: 'completed' | 'failed', errorCode: TranslationErrorCode | null) => tx`
        update comdraft.post_translation_job
        set status = ${status}, error_code = ${errorCode}, finished_at = now(),
          used_tokens = ${usage.tokens}, used_cost = ${usage.cost}
        where id = ${jobId}
      `;

      if (!job.same_source) {
        await finish('failed', 'source_changed');
        return 'source_changed';
      }

      const sourceUpdatedAt = tx`(
        select source_updated_at from comdraft.post_translation_job where id = ${jobId}
      )`;
      // upsert 의 excluded 는 본문 칸 읽기 권한이 필요해 쓰지 않음 (진행 중 작업이 하나뿐이라 둘 사이 경합 없음)
      const updated = await tx`
        update comdraft.post_translation
        set title = ${values.title}, slug = ${values.slug}, excerpt = ${values.excerpt},
          content = ${tx.json(content as Parameters<typeof tx.json>[0])},
          source_updated_at = ${sourceUpdatedAt}, updated_at = now()
        where post_id = ${job.post_id} and locale = ${job.target_locale} and origin = 'machine'
      `;

      if (updated.count === 0) {
        await tx`
          insert into comdraft.post_translation
            (post_id, locale, origin, title, slug, excerpt, content, source_updated_at)
          values (
            ${job.post_id}, ${job.target_locale}, 'machine', ${values.title}, ${values.slug},
            ${values.excerpt}, ${tx.json(content as Parameters<typeof tx.json>[0])}, ${sourceUpdatedAt}
          )
        `;
      }

      await finish('completed', null);
      return 'completed';
    }) as Promise<SaveTranslationOutcome>,

  fail: async (jobId, code, usage) => {
    await sql`
      update comdraft.post_translation_job
      set status = 'failed', error_code = ${code}, finished_at = now(),
        used_tokens = ${usage.tokens}, used_cost = ${usage.cost}
      where id = ${jobId} and status in ('queued', 'running')
    `;
  },
});
