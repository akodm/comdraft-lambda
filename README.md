# comdraft-lambda

**[comdraft](https://github.com/akodm/comdraft) 의 AI 초안 작성 Lambda 와 AWS 인프라 (Terraform)**

서비스: **[comdraft.dev](https://comdraft.dev)** · 웹 앱: [akodm/comdraft](https://github.com/akodm/comdraft)

comdraft 사용자가 커밋을 고르고 작성 요청을 보내면, 이 Lambda 가 GitHub 에서 커밋 상세를 읽고 Claude 로 기술 블로그 초안을 씁니다. 결과와 진행 상황은 DB 와 Supabase Realtime 으로 comdraft 화면에 전달됩니다.

> **comdraft-lambda** is the serverless AI writing pipeline behind [comdraft](https://comdraft.dev). An AWS Lambda behind API Gateway reads GitHub commits and diffs (plus pasted code snippets), then runs a multi-stage Claude pipeline (plan → analyze → write → review) to produce a technical blog draft in Markdown. Infrastructure is managed with Terraform, and Claude is called through Workload Identity Federation with no API key.

## 하는 일

```text
Next.js 서버 (comdraft) ──SigV4──▶ API Gateway (REST, IAM 인증, 스로틀)
                                      │ 비동기(Event) 호출, 즉시 202
                                      ▼
                               Lambda (Node.js 22, 이 저장소)
                                 준비 → 예상량 검사 → 기획 → 분석 → 작성 → 검토·조립 (Claude Haiku·Sonnet·Opus 5.5)
                                 단계마다 DB(draft_prompt) 갱신 + Supabase Realtime Broadcast
```

1. **준비**: GitHub 에서 커밋 상세와 코드 변경을 가져오고, 비밀 파일은 빼고 비밀값은 가립니다. 사용자가 직접 입력한 코드는 가상 커밋(`P1`, `P1.F1.H1`)으로 바꿔 커밋과 같은 방식으로 다룹니다(실행하지 않고 텍스트로만 씀). 참고 링크는 SSRF 방어를 거쳐 직접 가져옵니다.
2. **허용 확인·예상량 검사**: 먼저 AI 작성 중지·사용자 밴 여부를 확인해, 해당하면 Claude 를 부르지 않고 실패 처리합니다(`service_paused`, `user_banned`). 이어서 준비한 입력으로 사용할 토큰을 추정하고, 사용자의 주간 할당량(`quota_plan`, 집계는 `quota_reset_at` 이후 사용량만)을 넘으면 Claude 를 부르지 않고 거부합니다. 같은 사용자의 동시 요청은 DB 잠금으로 줄 세웁니다.
3. **기획 → 분석 → 작성**: 사용자가 고른 모델(Haiku·Sonnet·Opus)로 글의 구조를 잡고 본문을 씁니다. 분석 단계는 항상 Haiku 로 코드 변경을 분석합니다. 정보가 부족하면 기획 단계에서 되묻기 질문을 만들고 멈춥니다. 호출마다 실제 사용 토큰을 기록합니다. 선택된 프롬프트 팩에는 어드민이 `ai_prompt` 에 저장한 수정본이 적용되고, 필수 문자열이 빠진 수정본은 무시합니다.
4. **검토·조립**: 독자 기준으로 점검해 필요할 때만 고쳐 쓰고, 코드, 참고 링크, 빈칸을 모델 출력 대신 원문으로 바꿔 넣습니다. 모델이 직접 쓴 링크와 HTML 은 무력화합니다.

- DB 접근: `service_setting`(AI 중지), `ai_prompt`(프롬프트 수정본), `user.banned_at`·`user.quota_reset_at` 을 읽고, 콜드 스타트 때 프롬프트 기본값을 `ai_prompt_default` 에 올립니다(쓰기).
- 커밋 코드, 직접 입력 코드, 참고 링크 본문은 메모리에서만 쓰고 DB, 로그 어디에도 저장하지 않습니다.
- 오류는 Sentry 로만 보냅니다(`src/observability.ts`). 실패한 단계(`stage`), 사유 코드(`errorCode`), 이유(`reason`), 작업 id·종류·모델, 외부 API 상태 코드만 태그로 붙이고, SDK 의 자동 수집(헤더·본문·지역 변수 등)은 모두 끄며 메시지의 토큰 형태는 가립니다. 할당량 초과·밴·AI 중지·재로그인처럼 규칙에 따른 실패는 보내지 않습니다.
- 사용하지 않는 AWS 서비스: Step Functions, VPC, CloudWatch Logs(실행 역할에 `logs:*` 권한 없음), SQS (SNS 는 comdraft 의 일일 현황 보고 메일에만 씀)
- 요청/신호 형식과 오류 코드는 comdraft 의 `lib/generation/contract.ts` 와 이 저장소의 `src/contract.ts` 를 같게 유지합니다.

### 게시글 번역 (두 번째 함수)

```text
comdraft (게시할 때 번역 요청) ──SigV4──▶ API Gateway POST /translations { jobId }
                                            │ 비동기(Event) 호출, 즉시 202
                                            ▼
                                 Lambda ${name}-translation (src/translation/handler.ts)
                                   작업 시작 → AI 중지 확인 → 번역 조각 만들기 → Sonnet 번역 → 구조 검증 → 재조립 → 저장
```

- 원문은 작업 행(`post_translation_job.source`)의 스냅숏에서만 읽습니다. 요청 본문은 `{ jobId }` 뿐입니다.
- 본문은 문단·제목 블록마다 조각 하나로 보냅니다. 서식·링크는 `<mN>` 태그 번호로, 인라인 코드는 `<cN/>` 자리 표시로만 오가므로, AI 는 코드·링크 주소·이미지·문서 구조를 보지도 바꾸지도 못합니다. 결과의 조각 id·태그 종류와 개수가 원문과 다르면 저장하지 않습니다(`invalid_output`).
- 제목·slug·요약은 번역된 본문에서 comdraft 게시와 같은 규칙으로 만듭니다(`src/translation/text.ts`).
- 저장은 한 트랜잭션입니다. 그 사이 원문이 다시 게시됐으면 `source_changed` 로 실패하고, 이미 대체·시간 초과된 작업은 결과를 버립니다.
- 번역은 사용자 할당량에 들어가지 않습니다(사용량은 작업 행에만 기록). comdraft 가 하루 10회, 원문 30,000자, 글·언어마다 진행 중 작업 하나로 제한합니다.
- 조각 규칙과 오류 코드는 comdraft 의 `lib/translation/` 와 이 저장소의 `src/translation/` 를 같게 유지합니다(양쪽 테스트가 같은 입력·출력 표).

## 기술 스택

| 영역 | 사용 기술 |
| --- | --- |
| 런타임 | Node.js 22, TypeScript (esbuild 로 단일 번들) |
| AI | Anthropic SDK, Claude Haiku·Sonnet·Opus 5.5, Workload Identity Federation (API 키 없음) |
| 데이터 | Supabase Postgres (`postgres`), Supabase Realtime Broadcast |
| 날짜 | dayjs (할당량 주 경계, Asia/Seoul) |
| 인프라 | AWS API Gateway, Lambda, IAM, Terraform |
| 테스트 | `node:test` |

## 폴더 구조

```text
src/handler.ts       Lambda 진입점
src/run-job.ts       작업 한 건 실행 (상태 갱신, 할당량 예약, 실패 처리)
src/pipeline.ts      준비 → 기획 → 분석 → 작성 → 검토·조립
src/generation/      커밋 준비, 링크 수집, 비밀값 처리, 예상량, Claude 호출, 조립
src/prompts/         단계별 프롬프트 (한국어·영어)
src/jobs.ts          작업 저장소 (DB)
src/quota.ts         주간 할당량 규칙
src/translation/     게시글 번역 함수 (진입점, 조각, 번역 호출, 저장)
infra/               Terraform (API Gateway, Lambda, IAM)
```

## 개발

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build   # dist/index.mjs, dist/translation/index.mjs 를 만든 뒤 번들을 불러와 보는 smoke 검사(pnpm smoke)까지 실행
```

## 환경 변수

Lambda 환경 변수는 Terraform(`infra/lambda.tf`)이 주입함. 값은 git 제외 파일 `infra/terraform.tfvars` 에만 적음(README, 코드, 로그에 실제 값을 남기지 않음).

| 환경 변수 | Terraform 변수 | 설명 |
| --- | --- | --- |
| `DATABASE_URL` | `database_url` (sensitive) | Supabase 트랜잭션 풀러(6543) 주소 |
| `SUPABASE_URL` | `supabase_url` | Realtime Broadcast 전송용 |
| `SUPABASE_PUBLISHABLE_KEY` | `supabase_publishable_key` | Broadcast 신호 전송용 공개 키 |
| `ANTHROPIC_FEDERATION_RULE_ID` | `anthropic_federation_rule_id` | Anthropic 연동 규칙 ID (`fdrl_...`) |
| `ANTHROPIC_ORGANIZATION_ID` | `anthropic_organization_id` | Anthropic 조직 ID |
| `ANTHROPIC_SERVICE_ACCOUNT_ID` | `anthropic_service_account_id` | 연동 규칙이 가리키는 서비스 계정 ID (`svac_...`) |
| `ANTHROPIC_WORKSPACE_ID` | `anthropic_workspace_id` | 워크스페이스 ID (규칙이 워크스페이스 하나만 허용하면 빈 값) |
| `SENTRY_DSN` | `sentry_dsn` | Sentry 오류 보고 DSN (comdraft-lambda 프로젝트, 빈 값이면 보내지 않음) |
| `SENTRY_ENVIRONMENT` | `sentry_environment` | Sentry environment (기본 `production`) |
| `AWS_REGION` | (Lambda 가 자동으로 넣음) | Anthropic 연동·SDK 리전 |

번역 함수(`infra/translation.tf`)는 `DATABASE_URL` 에 `translation_database_url`(번역 전용 계정)을 넣고, Anthropic·Sentry 값은 작성 함수와 같이 씀. Supabase 키는 넣지 않음.

변수 견본은 `infra/terraform.tfvars.example` 에 있음 (필수·선택 표시, 기본값이 있는 설정, 적용 후 comdraft 에 넣을 출력값 포함).

### DB 계정 (최소 권한)

Lambda 는 웹 앱 계정(`comdraft`)이 아니라 전용 계정 `comdraft_lambda` 로 접속함. Lambda 는 남이 쓴 커밋·코드와 외부 웹페이지를 다루므로, 뚫려도 comdraft 스키마 전체를 읽거나 지울 수 없게 나눔. 권한은 `infra/db-role.sql` 에 있음.

- 읽기: 작업 행(`draft_prompt`), 초안의 id·주인·저장소(본문 제외), 저장소 owner/name, 사용자 id·등급·밴·사용량 초기화 시각(이름·이메일 제외), 사용량 정책, AI 중지 설정, 어드민 프롬프트
- 쓰기: 작업 행의 상태·결과·사용량 칸 13개, 프롬프트 기본값(`ai_prompt_default`)
- 그 밖의 테이블(게시글, 계정·토큰, 이미지 등)과 칸은 접근 불가

번역 함수는 따로 `comdraft_translation` 계정으로 접속함 (`infra/translation-db-role.sql`).

- 읽기: 번역 작업 행, 글의 id·updated_at(본문 제외), 번역 행의 키(post_id, locale, origin, 본문 제외), AI 중지 설정
- 쓰기: 번역 작업의 상태·사용량 칸, AI 번역 행 (지우기 없음). DB 정책(RLS)이 machine 행만, 그 글·언어의 running 작업이 있을 때만 허용
- 사용자·초안·저장소·게시글 본문은 접근 불가

적용은 아래 1~2 와 같고 파일만 `infra/translation-db-role.sql`, 주소는 `translation_database_url` 의 `comdraft_translation.<프로젝트 ref>` 로 넣음.

Lambda 코드가 새 칸이나 테이블을 읽거나 쓰게 되면 `infra/db-role.sql` 과 운영 DB 권한을 함께 늘려야 함 (늘리지 않으면 작업이 권한 오류로 실패).

적용 순서 (운영 DB 작업이라 사람이 직접):

1. 새 비밀번호를 만든다 (주소에 넣기 쉬운 문자만): `openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | cut -c1-40`
2. Supabase 대시보드 > SQL Editor 에서 `infra/db-role.sql` 의 `REPLACE_WITH_NEW_PASSWORD` 를 1의 값으로 바꿔 실행한다 (파일에는 실제 값을 적지 않는다)
3. `infra/terraform.tfvars` 의 `database_url` 에서 사용자 이름만 `comdraft.<프로젝트 ref>` → `comdraft_lambda.<프로젝트 ref>` 로, 비밀번호를 1의 값으로 바꾼다 (주소·포트 6543 은 그대로)
4. `terraform plan` 에서 Lambda 환경 변수만 바뀌는지 확인하고 `terraform apply`
5. comdraft 에서 초안을 하나 작성해 정상인지 확인한다. 실패하면 `database_url` 을 원래 값으로 되돌려 apply 하면 이전 상태로 돌아간다

Anthropic 인증은 API 키 없이 **Workload Identity Federation** 을 씀. Lambda 가 실행 역할로 AWS STS `GetWebIdentityToken` 을 호출해 받은 JWT 를 Anthropic 단기 토큰으로 교환함(SDK 가 캐시와 갱신을 처리). 위 값들은 모두 비밀값이 아닌 ID 이고, `ANTHROPIC_API_KEY` 는 쓰지 않음(설정돼 있으면 혼동의 원인이 되므로 넣지 말 것).

### Anthropic 연동 설정 (최초 1회)

1. AWS: IAM > Account settings 에서 **Outbound web identity federation** 을 켜고, 표시되는 **Get Token Issuer URL**(`https://<uuid>.tokens.sts.global.api.aws`)을 복사
2. `terraform apply` 로 실행 역할에 `sts:GetWebIdentityToken` 권한을 붙인 뒤, 출력값 `lambda_role_arn` 확인
3. Claude Console > Settings > Workload identity > **Connect workload** > AWS
   - 발급자(issuer): 1의 Issuer URL, JWKS 는 discovery
   - 규칙(rule): subject 를 `lambda_role_arn` 과 **정확히** 일치(끝에 `*` 없이), audience `https://api.anthropic.com`, scope `workspace:developer`, 토큰 수명 600초
   - 만들어진 `fdrl_...`, `svac_...`, 조직 ID(와 필요하면 워크스페이스 ID)를 `infra/terraform.tfvars` 에 넣고 다시 `terraform apply`

## 배포

1. AWS CLI 프로필 준비 (comdraft 전용 AWS 계정의 IAM 사용자)

   ```bash
   aws configure --profile comdraft-main-iam
   ```

2. 변수 파일 작성: `infra/terraform.tfvars.example` 을 `infra/terraform.tfvars` 로 복사해 값 입력 (git 제외)
3. 빌드 후 적용 (Lambda 코드를 바꿀 때도 같은 순서)

   ```bash
   pnpm build
   cd infra
   terraform init
   terraform plan
   terraform apply
   ```

4. Next.js 서버용 IAM 사용자(`invoker_user_name` 출력값)의 액세스 키를 직접 발급해 comdraft 의 Vercel 환경 변수에 등록
   (상태 파일에 비밀 키가 남지 않도록 Terraform 으로 만들지 않음)

   ```bash
   aws iam create-access-key --user-name comdraft-generation-invoker --profile comdraft-main-iam
   ```

5. 일일 현황 보고: 적용 후 `daily_report_email` 로 온 AWS 확인 메일의 "Confirm subscription" 을 누르고,
   `daily_report_topic_arn` 출력값을 comdraft 의 Vercel 환경 변수 `DAILY_REPORT_TOPIC_ARN` 에 등록
   (발행은 4번의 invoker 사용자 키를 그대로 사용, Terraform 사용자에게 SNS 토픽·구독 권한이 필요)
6. 번역: `translation_api_url` 출력값을 comdraft 의 Vercel 환경 변수 `TRANSLATION_API_URL` 에 넣고 `TRANSLATION_RUNNER=lambda` 로 켬
   (호출 키는 4번의 invoker 사용자 키를 그대로 씀, 이 사용자 정책에 `POST /translations` 가 함께 들어 있음)

## 배포 순서

comdraft 와 함께 바뀌는 변경은 아래 순서를 지킵니다.

1. comdraft 의 DB 마이그레이션을 로컬과 운영에 적용 (어드민 콘솔 기능은 0026 이 먼저 적용돼 있어야 Lambda 가 새 테이블·열을 읽고 `ai_prompt_default` 를 쓸 수 있음)
2. comdraft(Next.js) 배포: Lambda 가 읽는 작업 기록(예: `draft_prompt.reference_urls`)을 새 코드가 먼저 쓰도록 **Lambda 보다 먼저**
3. `pnpm build` 후 `infra` 에서 `terraform apply` 로 Lambda 배포

번역 함수를 처음 켤 때:

1. comdraft 마이그레이션 0033(번역 작업 테이블과 번역 행 정책)을 운영에 적용하고 comdraft 배포 (`TRANSLATION_RUNNER` 가 비어 있으면 번역 기능은 화면에서 숨겨짐)
2. 운영 DB 에 `infra/translation-db-role.sql` 적용, `translation_database_url` 작성
3. `pnpm build` → `terraform apply` (번역 함수, `/translations` 경로, invoker 권한)
4. Vercel 에 `TRANSLATION_API_URL`, `TRANSLATION_RUNNER=lambda` 를 넣고 다시 배포

## 주의

- 런타임은 `nodejs24.x` (AWS 지원 종료 2028-04-30): 올릴 때는 `infra/lambda.tf`, `infra/translation.tf` 의 `runtime` 과 `package.json` 의 `--target`, `engines.node`, `@types/node` 를 함께 바꿀 것
- `infra/terraform.tfstate` 에 Lambda 환경 변수(DB 주소 등)가 평문으로 저장됨: 공유하거나 커밋하지 않음 (Anthropic 은 연동 방식이라 키가 남지 않음)
- Terraform IAM 사용자에게 실행 역할의 인라인 정책을 붙일 권한(`iam:PutRolePolicy` 등, `role/terraform-lambda-*` 범위)이 있어야 함
- Lambda 실행 시간 제한(`lambda_timeout_seconds`)과 비동기 대기 시간(`lambda_max_event_age_seconds`)은
  comdraft 의 `GENERATION_LAMBDA_TIMEOUT_MS`, `GENERATION_QUEUED_TIMEOUT_MS` 와 맞출 것
- 신규 계정은 Lambda 계정 동시성 한도가 10 이라 예약 동시성을 걸 수 없음: 한도 상향 전까지 `lambda_reserved_concurrency = -1` (번역 함수의 `translation_reserved_concurrency` 도 같음, 상향 후 2 권장)
- 번역 함수 실행 시간 제한(`translation_timeout_seconds`, 300초)은 comdraft 의 `TRANSLATION_STALE_MS`(15분)보다 짧게 둘 것
