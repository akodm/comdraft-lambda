# 빌드 결과(dist/index.mjs, pnpm build)를 배포 파일로 묶음
data "archive_file" "lambda" {
  type        = "zip"
  source_dir  = "${path.module}/../dist"
  output_path = "${path.module}/build/lambda.zip"
}

# Lambda 실행 역할
# - CloudWatch Logs 를 쓰지 않기 위해 logs:* 권한(AWSLambdaBasicExecutionRole 등)을 붙이지 않음
#   → Lambda 가 로그 그룹/스트림을 만들지 못해 로그가 쌓이지 않음 (로깅은 Sentry 로)
# - VPC 를 쓰지 않으므로 네트워크 관련 권한도 없음
data "aws_iam_policy_document" "lambda_assume" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "lambda" {
  # Terraform 용 IAM 사용자의 권한 범위(role/terraform-lambda-*)에 맞춘 이름
  name               = "terraform-lambda-${var.name}"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

# Anthropic Workload Identity Federation: 실행 역할로 서명된 웹 ID 토큰(JWT)을 받아 Anthropic 토큰으로 교환
# - 계정 단위 설정 "Outbound web identity federation" 을 먼저 켜야 함 (IAM > Account settings, 수동)
# - audience 를 Anthropic 으로만 제한 (Lambda 가 털려도 다른 서비스용 토큰은 못 받게, audience 없는 요청도 거부)
data "aws_iam_policy_document" "lambda_web_identity" {
  statement {
    actions   = ["sts:GetWebIdentityToken"]
    resources = ["*"]

    condition {
      test     = "ForAllValues:StringEquals"
      variable = "sts:IdentityTokenAudience"
      values   = ["https://api.anthropic.com"]
    }

    condition {
      test     = "Null"
      variable = "sts:IdentityTokenAudience"
      values   = ["false"]
    }
  }
}

resource "aws_iam_role_policy" "lambda_web_identity" {
  name   = "anthropic-web-identity"
  role   = aws_iam_role.lambda.id
  policy = data.aws_iam_policy_document.lambda_web_identity.json
}

resource "aws_lambda_function" "generation" {
  function_name    = var.name
  description      = "comdraft AI 초안 작성 (구분 → 분석 → 작성)"
  role             = aws_iam_role.lambda.arn
  runtime          = "nodejs22.x"
  architectures    = ["arm64"]
  handler          = "index.handler"
  filename         = data.archive_file.lambda.output_path
  source_code_hash = data.archive_file.lambda.output_base64sha256
  timeout          = var.lambda_timeout_seconds
  memory_size      = var.lambda_memory_mb

  reserved_concurrent_executions = var.lambda_reserved_concurrency

  environment {
    variables = {
      DATABASE_URL             = var.database_url
      SUPABASE_URL             = var.supabase_url
      SUPABASE_PUBLISHABLE_KEY = var.supabase_publishable_key
      # Anthropic 인증은 API 키 대신 연동 규칙 ID 로 (비밀값 없음)
      ANTHROPIC_FEDERATION_RULE_ID = var.anthropic_federation_rule_id
      ANTHROPIC_ORGANIZATION_ID    = var.anthropic_organization_id
      ANTHROPIC_SERVICE_ACCOUNT_ID = var.anthropic_service_account_id
      ANTHROPIC_WORKSPACE_ID       = var.anthropic_workspace_id
      # 오류 보고 (CloudWatch Logs 대신, 빈 값이면 보내지 않음)
      SENTRY_DSN         = var.sentry_dsn
      SENTRY_ENVIRONMENT = var.sentry_environment
    }
  }
}

# 비동기 호출 설정: 실패 시 다시 실행하지 않음 (LLM 비용 중복 방지, 실패는 Lambda 가 DB 에 기록)
resource "aws_lambda_function_event_invoke_config" "generation" {
  function_name                = aws_lambda_function.generation.function_name
  maximum_retry_attempts       = 0
  maximum_event_age_in_seconds = var.lambda_max_event_age_seconds
}

# API Gateway 가 이 Lambda 를 호출할 수 있도록 허용 (POST /generations 만)
resource "aws_lambda_permission" "api_gateway" {
  statement_id  = "AllowApiGatewayInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.generation.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_api_gateway_rest_api.generation.execution_arn}/*/POST/generations"
}
