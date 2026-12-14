# 게시글 번역 함수 (comdraft 의 번역 요청 → POST /translations → 이 Lambda 비동기 호출)
# - 같은 배포 파일의 두 번째 진입점 dist/translation/index.mjs (pnpm build)
# - 실행 역할은 작성 함수와 같이 씀 (Anthropic 연동 규칙이 실행 역할 ARN 기준)
# - DB 는 번역 전용 최소 권한 계정 comdraft_translation (infra/translation-db-role.sql), Supabase 키는 넣지 않음
resource "aws_lambda_function" "translation" {
  function_name    = "${var.name}-translation"
  description      = "comdraft 게시글 AI 번역"
  role             = aws_iam_role.lambda.arn
  runtime          = "nodejs22.x"
  architectures    = ["arm64"]
  handler          = "translation/index.handler"
  filename         = data.archive_file.lambda.output_path
  source_code_hash = data.archive_file.lambda.output_base64sha256
  timeout          = var.translation_timeout_seconds
  memory_size      = var.lambda_memory_mb

  reserved_concurrent_executions = var.translation_reserved_concurrency

  environment {
    variables = {
      DATABASE_URL                 = var.translation_database_url
      ANTHROPIC_FEDERATION_RULE_ID = var.anthropic_federation_rule_id
      ANTHROPIC_ORGANIZATION_ID    = var.anthropic_organization_id
      ANTHROPIC_SERVICE_ACCOUNT_ID = var.anthropic_service_account_id
      ANTHROPIC_WORKSPACE_ID       = var.anthropic_workspace_id
      SENTRY_DSN                   = var.sentry_dsn
      SENTRY_ENVIRONMENT           = var.sentry_environment
    }
  }
}

# 실패해도 다시 실행하지 않음 (LLM 비용 중복 방지, 실패는 함수가 작업 행에 기록)
resource "aws_lambda_function_event_invoke_config" "translation" {
  function_name                = aws_lambda_function.translation.function_name
  maximum_retry_attempts       = 0
  maximum_event_age_in_seconds = var.lambda_max_event_age_seconds
}

resource "aws_lambda_permission" "api_gateway_translation" {
  statement_id  = "AllowApiGatewayInvokeTranslation"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.translation.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_api_gateway_rest_api.generation.execution_arn}/*/POST/translations"
}

resource "aws_api_gateway_resource" "translations" {
  rest_api_id = aws_api_gateway_rest_api.generation.id
  parent_id   = aws_api_gateway_rest_api.generation.root_resource_id
  path_part   = "translations"
}

# 본문은 { jobId } 만 (원문은 작업 행에서 읽으므로 다른 값은 받지 않음)
resource "aws_api_gateway_model" "translation_request" {
  rest_api_id  = aws_api_gateway_rest_api.generation.id
  name         = "TranslationRequest"
  content_type = "application/json"

  schema = jsonencode({
    "$schema"            = "http://json-schema.org/draft-04/schema#"
    type                 = "object"
    required             = ["jobId"]
    additionalProperties = false
    properties = {
      jobId = { type = "string", minLength = 1, maxLength = 64 }
    }
  })
}

# POST /translations: IAM 서명(SigV4) 요청만 (작성 요청과 같은 Next.js 서버 전용 IAM 사용자)
resource "aws_api_gateway_method" "translation_post" {
  rest_api_id          = aws_api_gateway_rest_api.generation.id
  resource_id          = aws_api_gateway_resource.translations.id
  http_method          = "POST"
  authorization        = "AWS_IAM"
  request_validator_id = aws_api_gateway_request_validator.body.id

  request_models = {
    "application/json" = aws_api_gateway_model.translation_request.name
  }
}

resource "aws_api_gateway_integration" "translation" {
  rest_api_id             = aws_api_gateway_rest_api.generation.id
  resource_id             = aws_api_gateway_resource.translations.id
  http_method             = aws_api_gateway_method.translation_post.http_method
  type                    = "AWS"
  integration_http_method = "POST"
  uri                     = aws_lambda_function.translation.invoke_arn
  passthrough_behavior    = "NEVER"

  request_parameters = {
    "integration.request.header.X-Amz-Invocation-Type" = "'Event'"
  }

  request_templates = {
    "application/json" = "$input.json('$')"
  }
}

resource "aws_api_gateway_method_response" "translation_accepted" {
  rest_api_id = aws_api_gateway_rest_api.generation.id
  resource_id = aws_api_gateway_resource.translations.id
  http_method = aws_api_gateway_method.translation_post.http_method
  status_code = "202"
}

resource "aws_api_gateway_integration_response" "translation_accepted" {
  rest_api_id = aws_api_gateway_rest_api.generation.id
  resource_id = aws_api_gateway_resource.translations.id
  http_method = aws_api_gateway_method.translation_post.http_method
  status_code = aws_api_gateway_method_response.translation_accepted.status_code

  response_templates = {
    "application/json" = jsonencode({ status = "accepted" })
  }

  depends_on = [aws_api_gateway_integration.translation]
}
