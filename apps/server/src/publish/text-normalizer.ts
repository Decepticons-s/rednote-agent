import { RednoteError } from '../../../../packages/shared/src/errors.js';

export function toPlainText(input: string): string {
  const withoutCodeFence = input
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1');

  const normalizedLines = withoutCodeFence
    .split('\n')
    .map((line) => line
      .replace(/^\s{0,3}#{1,6}\s+/u, '')
      .replace(/^\s*[-*+]\s+/u, '')
      .replace(/^\s*>\s?/u, '')
      .replace(/^\s*\d+\.\s+/u, '')
      .trimEnd())
    .join('\n');

  return normalizedLines
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function trimToMaxChars(input: string, maxChars: number): string {
  if (input.length <= maxChars) return input;

  const chunks = input
    .split(/([。！？!?\n])/u)
    .reduce<string[]>((acc, part, index, all) => {
      if (index % 2 === 0) {
        const next = all[index + 1] ?? '';
        const sentence = `${part}${next}`.trim();
        if (sentence) acc.push(sentence);
      }
      return acc;
    }, []);

  let result = '';
  for (const sentence of chunks) {
    const candidate = result ? `${result}${sentence}` : sentence;
    if (candidate.length > maxChars) break;
    result = candidate;
  }

  if (result) return result;
  return input.slice(0, maxChars);
}

export async function normalizeBodyForPublish(
  rawBody: string,
  llmRewrite: (prompt: string) => Promise<string>,
): Promise<{ body: string; bodyCharCount: number; rewritten: boolean }> {
  const plain = toPlainText(rawBody);

  if (plain.length <= 1000) {
    return {
      body: plain,
      bodyCharCount: plain.length,
      rewritten: false,
    };
  }

  const rewritePrompt = [
    '请将以下小红书草稿压缩为1000字以内。',
    '必须是纯文本，不要使用Markdown标记。',
    '保持核心卖点、场景描述、语气和行动引导。',
    '',
    plain,
  ].join('\n');

  let rewritten = '';
  try {
    rewritten = toPlainText(await llmRewrite(rewritePrompt));
  } catch (error) {
    throw new RednoteError(
      'PUBLISH_PREP_FAILED',
      `正文压缩失败: ${(error as Error).message}`,
      true,
    );
  }

  const bounded = trimToMaxChars(rewritten || plain, 1000).trim();

  return {
    body: bounded,
    bodyCharCount: bounded.length,
    rewritten: true,
  };
}
