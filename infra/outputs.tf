output "generation_api_url" {
  description = "Next.js 의 작성 요청 주소 (GENERATION_API_URL)"
  value       = "${aws_api_gateway_stage.prod.invoke_url}/generations"
}

output "translation_api_url" {
  description = "Next.js 의 번역 요청 주소 (TRANSLATION_API_URL)"
  value       = "${aws_api_gateway_stage.prod.invoke_url}/translations"
}

output "translation_function_name" {
  value = aws_lambda_function.translation.function_name
}

output "invoker_user_name" {
  description = "Next.js 서버용 IAM 사용자 (액세스 키는 직접 발급)"
  value       = aws_iam_user.invoker.name
}

output "lambda_function_name" {
  value = aws_lambda_function.generation.function_name
}

output "lambda_role_arn" {
  description = "Anthropic 연동 규칙의 subject 로 정확히 맞출 Lambda 실행 역할 ARN"
  value       = aws_iam_role.lambda.arn
}

output "daily_report_topic_arn" {
  description = "Next.js 의 일일 현황 보고 발행 대상 (DAILY_REPORT_TOPIC_ARN)"
  value       = aws_sns_topic.daily_report.arn
}
