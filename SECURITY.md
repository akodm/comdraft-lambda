# 보안 문제 제보 (Security Policy)

comdraft-lambda는 [comdraft](https://github.com/akodm/comdraft)([comdraft.dev](https://comdraft.dev))의 AI 초안 작성 Lambda와 AWS 인프라입니다. 보안 문제를 찾으셨다면 알려 주세요.

## 제보 방법

**공개 이슈, PR, 토론에는 올리지 말아 주세요.** 고치기 전에 다른 사람이 악용할 수 있습니다.

1. 이 저장소의 [Security 탭 → Report a vulnerability](https://github.com/akodm/comdraft-lambda/security/advisories/new)로 비공개 제보를 남겨 주세요.
2. 아래 내용을 함께 적어 주시면 빠르게 확인할 수 있습니다.
   - 문제가 있는 파일 위치나 인프라 설정
   - 재현 방법 (요청 예시, 순서)
   - 예상되는 영향 (예: 다른 사용자의 저장소 읽기, 과금 유발)

## 처리 과정

- 제보를 받으면 7일 안에 확인 답장을 드립니다.
- 문제가 확인되면 고치는 일정을 공유하고, 고친 뒤 제보 내용을 공개할 시점을 함께 정합니다.
- 원하시면 고친 기록에 제보자로 이름을 남겨 드립니다.

## 범위

- 대상: 이 저장소의 Lambda 코드와 Terraform 인프라 설정, comdraft.dev 서비스
- 대상 아님: 서비스 거부(DoS) 공격 시도, AI 비용을 일부러 크게 발생시키는 시도, 다른 사용자의 계정·데이터에 실제로 접근하는 테스트, AWS·Anthropic·GitHub 등 외부 서비스 자체의 문제

테스트는 본인 계정과 본인 저장소로만 해 주세요.

---

## Reporting a vulnerability (English)

Please **do not** open a public issue. Report it privately via [Security → Report a vulnerability](https://github.com/akodm/comdraft-lambda/security/advisories/new) with the affected file or infrastructure setting, steps to reproduce, and the expected impact. You will get a reply within 7 days. Please test only with your own account and repositories, and do not run denial-of-service or cost-inflating tests.
