variable "aws_region" {
  description = "AWS 리전 (Supabase 와 같은 서울)"
  type        = string
  default     = "ap-northeast-2"
}

variable "aws_profile" {
  description = "Terraform 이 사용할 AWS CLI 프로필 이름 (~/.aws/credentials)"
  type        = string
}

variable "name" {
  description = "리소스 이름 접두사"
  type        = string
  default     = "comdraft-generation"
}

variable "database_url" {
  description = "Supabase Supavisor 트랜잭션 풀러(6543) 주소, comdraft_lambda 전용 계정 (infra/db-role.sql)"
  type        = string
  sensitive   = true
}

variable "translation_database_url" {
  description = "번역 함수의 DB 주소: Supavisor 트랜잭션 풀러(6543), comdraft_translation 전용 계정 (infra/translation-db-role.sql)"
  type        = string
  sensitive   = true
}

variable "supabase_url" {
  description = "Supabase 프로젝트 URL (Realtime Broadcast 전송용)"
  type        = string
}

variable "supabase_publishable_key" {
  description = "Supabase 공개 키 (Broadcast 신호 전송용)"
  type        = string
}

# Anthropic Workload Identity Federation (API 키 대신 Lambda 실행 역할로 인증, 모두 비밀값이 아닌 ID)
# Claude Console > Settings > Workload identity 에서 만든 연동 규칙의 값
variable "anthropic_federation_rule_id" {
  description = "Anthropic 연동 규칙 ID (fdrl_...)"
  type        = string
}

variable "anthropic_organization_id" {
  description = "Anthropic 조직 ID (UUID)"
  type        = string
}

variable "anthropic_service_account_id" {
  description = "연동 규칙이 가리키는 Anthropic 서비스 계정 ID (svac_...)"
  type        = string
}

variable "anthropic_workspace_id" {
  description = "토큰을 받을 Anthropic 워크스페이스 ID (wrkspc_..., 규칙이 워크스페이스 하나만 허용하면 빈 값)"
  type        = string
  default     = ""
}

# Sentry 오류 보고 (comdraft-lambda 프로젝트의 DSN, 빈 값이면 보내지 않음)
variable "sentry_dsn" {
  description = "Sentry DSN (comdraft-lambda 프로젝트, Sentry > Settings > Projects > Client Keys)"
  type        = string
  default     = ""
}

variable "sentry_environment" {
  description = "Sentry environment 이름"
  type        = string
  default     = "production"
}

variable "lambda_timeout_seconds" {
  description = "Lambda 실행 시간 제한 초 (기본 720 = 12분, 높은 모델의 호출 제한을 담는다. Next.js lib/generation/contract.ts 의 GENERATION_LAMBDA_TIMEOUT_MS 와 맞출 것)"
  type        = number
  default     = 720
}

variable "lambda_memory_mb" {
  description = "Lambda 메모리"
  type        = number
  default     = 256
}

variable "lambda_reserved_concurrency" {
  description = "동시에 실행할 수 있는 최대 작업 수 (-1: 제한 없음). 계정 동시성 한도가 10 인 신규 계정에서는 예약할 수 없으므로 -1 유지"
  type        = number
  default     = -1
}

variable "lambda_max_event_age_seconds" {
  description = "비동기 호출이 대기열에서 기다릴 수 있는 최대 시간 (Next.js 의 GENERATION_QUEUED_TIMEOUT_MS 와 맞출 것)"
  type        = number
  default     = 60
}

variable "translation_timeout_seconds" {
  description = "번역 함수 실행 시간 제한 초 (Sonnet 호출 제한 240초를 담는다. comdraft 의 TRANSLATION_STALE_MS 15분보다 짧게)"
  type        = number
  default     = 300
}

variable "translation_reserved_concurrency" {
  description = "번역 함수 동시 실행 수 (-1: 제한 없음). 계정 동시성 한도가 10 인 신규 계정에서는 예약할 수 없으므로 -1 유지 (한도를 올리면 2)"
  type        = number
  default     = -1
}

variable "api_throttle_rate_limit" {
  description = "API Gateway 전체 초당 요청 수"
  type        = number
  default     = 1
}

variable "api_throttle_burst_limit" {
  description = "API Gateway 순간 허용 요청 수"
  type        = number
  default     = 5
}

variable "daily_report_email" {
  description = "주간 현황 보고를 받을 이메일 (SNS 이메일 구독)"
  type        = string
}
