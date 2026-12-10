-- comdraft-lambda 전용 DB 계정 (최소 권한)
--
-- 왜: Lambda 는 남이 쓴 커밋·코드와 외부 웹페이지를 다룬다. 의존성 취약점 등으로 Lambda 가 뚫려도
--     comdraft 스키마 전체(사용자, 모든 초안 본문, 게시글)를 읽고 지울 수 없게, 웹 앱 계정(comdraft)과 나눈다.
--
-- 적용: Supabase 대시보드 > SQL Editor 에서 postgres 로 실행 (운영 DB 작업이라 사람이 직접).
--       'REPLACE_WITH_NEW_PASSWORD' 는 실행 전에 새로 만든 비밀번호로 바꾼다 (이 파일에 실제 값을 적어 커밋하지 않는다).
--
-- Lambda 코드(src/jobs.ts, src/quota.ts, src/prompt-defaults.ts)가 새 칸을 읽거나 쓰게 되면 여기에도 권한을 더해야 한다.
-- 새 테이블은 기본 권한이 없으므로, 허용하지 않은 테이블은 Lambda 가 읽을 수 없다.

begin;

create role comdraft_lambda with login password 'REPLACE_WITH_NEW_PASSWORD';

grant usage on schema comdraft to comdraft_lambda;

-- 작업 행: 읽기 (작업 하나의 입력과 같은 사용자의 사용량 합계), 상태·결과 칸만 쓰기
grant select on comdraft.draft_prompt to comdraft_lambda;
grant update (
  status,
  step,
  started_at,
  finished_at,
  result,
  tags,
  error_code,
  analysis,
  clarification,
  estimated_tokens,
  estimated_cost,
  used_tokens,
  used_cost
) on comdraft.draft_prompt to comdraft_lambda;

-- 초안: 작업이 가리키는 저장소와 주인만 (본문 content 는 읽지 않음)
grant select (id, user_id, repository_id) on comdraft.draft to comdraft_lambda;

-- 저장소: GitHub 조회에 쓰는 owner/name 만
grant select (id, owner_login, name) on comdraft.github_repository to comdraft_lambda;

-- 사용자: 밴 여부와 사용량 등급·초기화 시각만 (이름·이메일은 읽지 않음)
grant select (id, role, banned_at, quota_reset_at) on comdraft."user" to comdraft_lambda;

-- 사용량 정책, AI 작성 중지 설정, 어드민이 고친 프롬프트: 읽기만
grant select (role, weekly_cost_limit, overrun_ratio, reset_timezone, reset_weekday, reset_hour)
  on comdraft.quota_plan to comdraft_lambda;
grant select (key, value) on comdraft.service_setting to comdraft_lambda;
grant select (locale, key, content) on comdraft.ai_prompt to comdraft_lambda;

-- 프롬프트 기본값: Lambda 가 시작할 때 코드의 기본 문구로 통째로 바꿔 올림 (어드민이 키 목록을 읽는 곳)
grant select, insert, delete on comdraft.ai_prompt_default to comdraft_lambda;

commit;
