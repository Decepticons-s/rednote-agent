import type { PublishImageItem } from '../../../../packages/shared/src/types.js';

export async function rewriteImagePrompts(
  suggestions: string[],
  rewriteWithLLM: (suggestion: string, index: number) => Promise<string>,
): Promise<PublishImageItem[]> {
  const result: PublishImageItem[] = [];

  for (let index = 0; index < suggestions.length; index += 1) {
    const suggestion = suggestions[index]?.trim() ?? '';
    if (!suggestion) continue;

    let rewrittenPrompt = '';
    try {
      rewrittenPrompt = (await rewriteWithLLM(suggestion, index)).trim();
    } catch {
      rewrittenPrompt = [
        '9:16 vertical composition, realistic photograph style.',
        'Natural lifestyle flat-lay shot for Xiaohongshu post.',
        `Scene: ${suggestion}`,
        'Soft natural lighting, warm muted tones, real texture details.',
        'All visible text in Chinese characters except brand names.',
        'Style: authentic mobile photography, NOT AI-generated looking.',
      ].join(' ');
    }

    result.push({
      index: result.length + 1,
      originalSuggestion: suggestion,
      rewrittenPrompt,
      status: 'pending',
      attempts: 0,
    });
  }

  return result;
}
