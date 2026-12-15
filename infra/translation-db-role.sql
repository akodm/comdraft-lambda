-- comdraft 게시글 번역 함수 전용 DB 계정 (최소 권한)
--
-- 왜: 번역 함수는 글 본문을 AI 에 보내고 받은 결과를 쓴다. 함수가 뚫려도 사용자·초안·저장소·다른 글을 읽거나
--     원문 행을 고칠 수 없게, 작성 함수 계정(comdraft_lambda)·웹 앱 계정(comdraft)과 나눈다.
--     post_translation 쓰기는 DB 정책(RLS)이 한 번 더 막는다: machine 행만, 그 글·언어의 running 번역 작업이 있을 때만.
--
-- 적용: comdraft 마이그레이션 0033(post_translation_job, post_translation 정책)이 운영에 들어간 뒤,
--       Supabase 대시보드 > SQL Editor 에서 postgres 로 실행 (운영 DB 작업이라 사람이 직접).
--       'REPLACE_WITH_NEW_PASSWORD' 는 실행 전에 새로 만든 비밀번호로 바꾼다 (이 파일에 실제 값을 적어 커밋하지 않는다).
--
-- 번역 코드(src/translation/store.ts)가 새 칸을 읽거나 쓰게 되면 여기에도 권한을 더해야 한다.

begin;

create role comdraft_translation with login password 'REPLACE_WITH_NEW_PASSWORD';

grant usage on schema comdraft to comdraft_translation;

-- 번역 작업: 읽기 (원문 스냅숏과 대상 언어), 상태·결과 칸만 쓰기
grant select on comdraft.post_translation_job to comdraft_translation;
grant update (status, error_code, started_at, finished_at, used_tokens, used_cost)
  on comdraft.post_translation_job to comdraft_translation;

-- 원문 글: 다시 게시됐는지 비교할 id·updated_at 만 (본문은 작업 스냅숏에서 읽음)
grant select (id, updated_at) on comdraft.post to comdraft_translation;

-- 번역 행: 찾을 키만 읽고 (다른 언어·원문 본문은 읽지 않음), AI 번역 행 칸만 쓰기. 지우기 권한 없음
grant select (post_id, locale, origin) on comdraft.post_translation to comdraft_translation;
grant insert (post_id, locale, origin, title, slug, excerpt, content, source_updated_at)
  on comdraft.post_translation to comdraft_translation;
grant update (title, slug, excerpt, content, source_updated_at, updated_at)
  on comdraft.post_translation to comdraft_translation;

-- AI 기능 중지 설정: 읽기만
grant select (key, value) on comdraft.service_setting to comdraft_translation;

commit;
