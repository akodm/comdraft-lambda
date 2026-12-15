import type Anthropic from '@anthropic-ai/sdk';
import { GetWebIdentityTokenCommand, STSClient } from '@aws-sdk/client-sts';
import type { FederationConfig } from '../config.ts';
import { createAnthropicClient } from './anthropic-client.ts';

// 같은 실행 환경(웜 스타트)에서는 클라이언트를 재사용해 교환한 Anthropic 토큰을 캐시로 씀 (작성·번역 함수 공통)
let anthropicClient: Anthropic | null = null;

export const getFederatedAnthropicClient = (config: {
  federation: FederationConfig;
  awsRegion: string;
}): Anthropic => {
  if (!anthropicClient) {
    // GetWebIdentityToken 은 리전 STS 엔드포인트에서만 제공됨
    const sts = new STSClient({ region: config.awsRegion });

    anthropicClient = createAnthropicClient(config.federation, async (request) => {
      const output = await sts.send(new GetWebIdentityTokenCommand(request));
      return output.WebIdentityToken;
    });
  }

  return anthropicClient;
};
