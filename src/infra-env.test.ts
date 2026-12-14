import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

// Lambda 코드가 읽는 환경 변수, Terraform 이 넣는 환경 변수, 변수 견본(terraform.tfvars.example)이
// 서로 어긋나지 않게 지키는 검사
// - 코드에서 새 환경 변수를 읽으면 infra/lambda.tf 의 environment 와 variables.tf, 견본에도 넣어야 통과
// - 필수 Terraform 변수(기본값 없음)를 추가하면 견본에도 적어야 통과

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SRC = join(ROOT, 'src');
const INFRA = join(ROOT, 'infra');

// Lambda 실행 환경이 알아서 넣는 값
const PROVIDED_BY_LAMBDA = new Set(['AWS_REGION']);
// 코드가 읽지만 Terraform 이 일부러 넣지 않는 선택 값 (비면 그 기능만 생략)
const OPTIONAL_NOT_INJECTED = new Set(['SENTRY_RELEASE']);

const ENV_READ_PATTERNS = [
  /process\.env\.([A-Z][A-Z0-9_]*)/g,
  /\benv\.([A-Z][A-Z0-9_]*)/g,
  /requireEnv\(\s*env\s*,\s*['"]([A-Z][A-Z0-9_]*)['"]/g,
];

const listSourceFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);

    if (entry.isDirectory()) {
      return listSourceFiles(path);
    }

    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : [];
  });

// 주석 줄은 빼고 본다 (비밀값 가리기 설명처럼 예시로 적은 이름이 섞이지 않게)
const stripCommentLines = (source: string) =>
  source
    .split('\n')
    .filter((line) => !/^\s*(\/\/|\/?\*)/.test(line))
    .join('\n');

/** 소스 코드에서 읽는 환경 변수 이름 → 처음 나온 파일 */
export const collectEnvReads = (files: string[]) => {
  const reads = new Map<string, string>();

  for (const file of files) {
    const source = stripCommentLines(readFileSync(file, 'utf8'));

    for (const pattern of ENV_READ_PATTERNS) {
      for (const [, name] of source.matchAll(pattern)) {
        if (!reads.has(name)) {
          reads.set(name, relative(ROOT, file));
        }
      }
    }
  }

  return reads;
};

/** lambda.tf 의 environment { variables = { ... } } 안의 이름 */
export const parseLambdaEnvironment = (tf: string) => {
  const block = /environment\s*\{\s*variables\s*=\s*\{([\s\S]*?)\n\s*\}/.exec(tf);

  assert.ok(block, 'lambda.tf 에서 environment 블록을 찾지 못함');

  return new Set([...block[1].matchAll(/^\s*([A-Z][A-Z0-9_]*)\s*=/gm)].map(([, name]) => name));
};

/** variables.tf 의 변수 이름과 기본값 여부 */
export const parseVariables = (tf: string) =>
  new Map(
    tf
      .split(/^variable\s+/m)
      .slice(1)
      .map((block) => {
        const name = /^"([^"]+)"/.exec(block)?.[1] ?? '';

        return [name, /^\s*default\s*=/m.test(block)] as const;
      }),
  );

/** 견본에 적힌 변수 이름 (주석 처리한 `# name = ` 줄은 따로) */
export const parseTfvarsExample = (content: string) => {
  const active = new Set<string>();
  const commented = new Set<string>();

  for (const [, hash, name] of content.matchAll(/^(#\s*)?([a-z][a-z0-9_]*)\s*=/gm)) {
    (hash ? commented : active).add(name);
  }

  return { active, commented };
};

describe('Lambda 환경 변수와 Terraform', () => {
  const reads = collectEnvReads(listSourceFiles(SRC));
  const injected = parseLambdaEnvironment(readFileSync(join(INFRA, 'lambda.tf'), 'utf8'));
  const variables = parseVariables(readFileSync(join(INFRA, 'variables.tf'), 'utf8'));
  const example = parseTfvarsExample(readFileSync(join(INFRA, 'terraform.tfvars.example'), 'utf8'));

  it('코드가 읽는 환경 변수를 Terraform 이 모두 넣음', () => {
    const missing = [...reads]
      .filter(([name]) => !PROVIDED_BY_LAMBDA.has(name) && !OPTIONAL_NOT_INJECTED.has(name) && !injected.has(name))
      .map(([name, file]) => `${name} (${file})`);

    assert.deepEqual(missing, [], `infra/lambda.tf environment 에 없는 환경 변수: ${missing.join(', ')}`);
  });

  it('Terraform 이 넣는 환경 변수는 코드가 모두 읽음', () => {
    const unused = [...injected].filter((name) => !reads.has(name));

    assert.deepEqual(unused, [], `코드가 읽지 않는데 lambda.tf 가 넣는 환경 변수: ${unused.join(', ')}`);
  });

  it('필수 Terraform 변수(기본값 없음)를 견본에 모두 적어 둠', () => {
    const missing = [...variables].filter(([name, hasDefault]) => !hasDefault && !example.active.has(name)).map(([name]) => name);

    assert.deepEqual(missing, [], `terraform.tfvars.example 에 없는 필수 변수: ${missing.join(', ')}`);
  });

  it('견본에는 variables.tf 에 있는 변수만 적음', () => {
    const unknown = [...example.active, ...example.commented].filter((name) => !variables.has(name));

    assert.deepEqual(unknown, [], `variables.tf 에 없는 변수: ${unknown.join(', ')}`);
  });
});

describe('번역 함수 환경 변수 (infra/translation.tf)', () => {
  const reads = collectEnvReads(listSourceFiles(SRC));
  const injected = parseLambdaEnvironment(readFileSync(join(INFRA, 'translation.tf'), 'utf8'));

  it('loadTranslationConfig 가 읽는 값을 모두 넣고, Supabase 키는 넣지 않음', () => {
    for (const name of ['DATABASE_URL', 'ANTHROPIC_FEDERATION_RULE_ID', 'ANTHROPIC_ORGANIZATION_ID', 'ANTHROPIC_SERVICE_ACCOUNT_ID']) {
      assert.ok(injected.has(name), `translation.tf environment 에 없는 환경 변수: ${name}`);
    }

    assert.deepEqual([...injected].filter((name) => name.startsWith('SUPABASE_')), []);
  });

  it('넣는 환경 변수는 코드가 모두 읽음', () => {
    const unused = [...injected].filter((name) => !reads.has(name));

    assert.deepEqual(unused, [], `코드가 읽지 않는데 translation.tf 가 넣는 환경 변수: ${unused.join(', ')}`);
  });
});

describe('파서', () => {
  it('lambda.tf 의 environment 이름만 뽑음', () => {
    const tf = 'resource "x" "y" {\n  environment {\n    variables = {\n      A_KEY = var.a\n      # 주석\n      B_KEY = var.b\n    }\n  }\n  timeout = 1\n}\n';

    assert.deepEqual([...parseLambdaEnvironment(tf)], ['A_KEY', 'B_KEY']);
  });

  it('variables.tf 의 기본값 여부를 구분함', () => {
    const tf = 'variable "a" {\n  type = string\n}\n\nvariable "b" {\n  type    = number\n  default = 1\n}\n';

    assert.deepEqual([...parseVariables(tf)], [
      ['a', false],
      ['b', true],
    ]);
  });

  it('견본의 주석 처리한 변수를 따로 셈', () => {
    const { active, commented } = parseTfvarsExample('# 설명\na = "x"\n# b = 1\n# C_KEY 는 자동\n');

    assert.deepEqual([...active], ['a']);
    assert.deepEqual([...commented], ['b']);
  });

  it('주석 줄의 환경 변수 이름은 세지 않음', () => {
    assert.equal(stripCommentLines('// process.env.API_KEY\nconst a = env.REAL;\n * env.DOC'), 'const a = env.REAL;');
  });
});
