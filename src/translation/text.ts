import type { JSONContent } from './contract.ts';

/**
 * 번역된 본문에서 번역 행의 제목·slug·요약 (comdraft 게시 액션과 같은 규칙)
 * - comdraft 의 lib/studio/draft-content.ts extractDraftTitle, lib/posts/post-path.ts createPostSlug,
 *   lib/posts/post-content.ts extractPostExcerpt, lib/translation/values.ts 와 같은 결과를 내야 함
 *   (text.test.ts 의 표는 comdraft lib/translation/values.test.ts 와 같은 입력·출력)
 */

const MAX_TITLE_LENGTH = 200;
const POST_SLUG_MAX_LENGTH = 60;
const POST_EXCERPT_MAX_LENGTH = 160;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const getChildren = (node: JSONContent): JSONContent[] =>
  Array.isArray(node.content) ? node.content.filter(isRecord) : [];

const getNodeText = (node: JSONContent): string => {
  if (node.type === 'text') {
    return node.text ?? '';
  }

  return (node.content ?? []).map(getNodeText).join('');
};

// 첫 번째 제목(heading), 없으면 내용이 있는 첫 블록의 글자
export const extractDraftTitle = (doc: JSONContent): string => {
  const blocks = (doc.content ?? []).map((node) => ({
    isHeading: node.type === 'heading',
    text: getNodeText(node).replace(/\s+/g, ' ').trim(),
  }));
  const block =
    blocks.find(({ isHeading, text }) => isHeading && text) ??
    blocks.find(({ text }) => text);

  return (block?.text ?? '').slice(0, MAX_TITLE_LENGTH);
};

export const createPostSlug = (title: string): string => {
  const slug = title
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');

  return Array.from(slug).slice(0, POST_SLUG_MAX_LENGTH).join('').replace(/-+$/g, '');
};

const getParagraphText = (node: JSONContent): string => {
  if (node.type === 'text') {
    return typeof node.text === 'string' ? node.text : '';
  }

  // 줄바꿈은 단어가 붙지 않도록 공백으로
  if (node.type === 'hardBreak') {
    return ' ';
  }

  return getChildren(node).map(getParagraphText).join('');
};

// 목록용 요약 (최상위 문단 글자만 이어 160자까지)
export const extractPostExcerpt = (doc: JSONContent): string => {
  if (!isRecord(doc)) {
    return '';
  }

  const text = getChildren(doc)
    .filter((node) => node.type === 'paragraph')
    .map((node) => getParagraphText(node).replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' ');

  return Array.from(text).slice(0, POST_EXCERPT_MAX_LENGTH).join('').trim();
};

// 번역 행의 제목·slug·요약 (제목이 비면 null: 번역 결과로 쓸 수 없음)
export const buildTranslatedValues = (content: JSONContent) => {
  const title = extractDraftTitle(content);

  if (!title) {
    return null;
  }

  return { title, slug: createPostSlug(title), excerpt: extractPostExcerpt(content) };
};
