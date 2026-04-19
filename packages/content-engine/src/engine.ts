// ============================================================
// Content Engine — 小红书内容生成核心
// 使用 LLM 将研究材料转化为平台原生内容
// ============================================================

import type {
  ContentRequest, TopicPool, Topic, Draft,
  ResearchSource, BrandProfile, Product,
} from '@rednote/shared';
import { generateId, now } from '@rednote/shared';
import { LLMClient, type ChatMessage } from './llm-client.js';

/**
 * 内容引擎
 * 负责选题生成、草稿生成、研究摘要
 */
export class ContentEngine {
  private llm: LLMClient;

  constructor(llm?: LLMClient) {
    this.llm = llm ?? new LLMClient();
  }

  // ---- 研究材料摘要 ----

  async summarizeResearch(sources: ResearchSource[]): Promise<string> {
    const sourceSummary = sources.map((s, i) => {
      const metrics = s.metrics
        ? `(点赞: ${s.metrics.likes ?? '-'}, 评论: ${s.metrics.comments ?? '-'}, 收藏: ${s.metrics.bookmarks ?? '-'})`
        : '';
      return `[${i + 1}] ${s.type} | ${s.title ?? '无标题'} ${metrics}\n${s.content?.slice(0, 300) ?? ''}`;
    }).join('\n---\n');

    const messages: ChatMessage[] = [
      {
        role: 'system',
        content: `你是一个小红书内容研究分析师。请分析以下研究材料，提炼出：
1. 热门标题结构和套路
2. 高频卖点和用户痛点
3. 评论区真实问题和需求
4. 常用视觉风格和 CTA
5. 当前内容缺口（竞品没覆盖到的角度）
6. 可借鉴的表达方式

请用结构化中文输出。`,
      },
      {
        role: 'user',
        content: `研究材料 (${sources.length}条):\n\n${sourceSummary}`,
      },
    ];

    const response = await this.llm.chat(messages, { temperature: 0.5, maxTokens: 2000 });
    return response.content;
  }

  // ---- 选题生成 ----

  async generateTopics(request: ContentRequest): Promise<TopicPool> {
    const researchSummary = this.formatResearchForPrompt(request.research);
    const brandContext = this.formatBrandForPrompt(request.brand, request.product);
    const briefId = generateId();

    const messages: ChatMessage[] = [
      {
        role: 'system',
        content: `你是一个资深小红书内容策划师。你的任务是基于研究材料和品牌资料，生成高质量的小红书选题。

要求：
1. 每个选题必须有明确的切入角度，不能是泛泛而谈
2. 每个选题必须引用至少一条研究材料作为灵感来源
3. 选题应覆盖不同角度：使用场景、痛点解决、种草测评、对比横评、教程攻略等
4. 标题要符合小红书爆文标题套路（疑问式、数字式、对比式、反转式等）
5. 不能有未经证实的功效承诺

请返回 JSON 格式：
{
  "topics": [
    {
      "title": "选题标题",
      "angle": "切入角度描述",
      "rationale": "为什么选这个角度（引用研究材料编号）",
      "sourceRefs": ["引用的研究材料编号"]
    }
  ]
}`,
      },
      {
        role: 'user',
        content: `品牌/产品信息：
${brandContext}

目标：${request.goal}

研究材料：
${researchSummary}

请生成 5-7 个小红书选题。`,
      },
    ];

    const result = await this.llm.chatJSON<{
      topics: Array<{
        title: string;
        angle: string;
        rationale: string;
        sourceRefs: string[];
      }>;
    }>(messages, { temperature: 0.8, maxTokens: 3000 });

    const topics: Topic[] = result.topics.map((t) => ({
      id: generateId(),
      briefId,
      title: t.title,
      angle: t.angle,
      rationale: t.rationale,
      sourceRefs: t.sourceRefs,
      selected: false,
    }));

    return {
      briefId,
      topics,
      generatedAt: now(),
    };
  }

  // ---- 草稿生成 ----

  async generateDraft(
    topic: Topic,
    brand: BrandProfile,
    product: Product,
    research: ResearchSource[],
    workspaceId: string,
  ): Promise<Draft> {
    const brandContext = this.formatBrandForPrompt(brand, product);
    const researchSummary = this.formatResearchForPrompt(research);

    const messages: ChatMessage[] = [
      {
        role: 'system',
        content: `你是一个小红书爆文写手。根据选题和品牌资料，生成一篇完整的小红书笔记草稿。

输出要求（JSON 格式）：
{
  "titles": ["标题1", "标题2", "标题3"],
  "body": "正文内容（使用emoji，分段清晰，场景化表达，不要像商品说明书）",
  "hashtags": ["标签1", "标签2", "标签3", "标签4", "标签5"],
  "coverText": "封面文案（短、具体、有画面感）",
  "imagesSuggestions": ["第1张图：功能描述和文案", "第2张图：..."],
  "commentGuide": "评论区引导语（鼓励分享经验或提问）"
}

写作原则：
1. 语气贴合小红书，像朋友分享不像广告
2. 有具体场景和使用体验，不泛泛介绍
3. 正文 300-800 字
4. 标题 ≤20 字，多给 3 个备选
5. 标签包含：搜索词、场景词、人群词、商品词
6. 不做夸大承诺
7. 引用研究材料中的真实用户痛点
8. 使用适当的 emoji 增强阅读体验`,
      },
      {
        role: 'user',
        content: `选题：${topic.title}
切入角度：${topic.angle}

品牌/产品：
${brandContext}

研究参考：
${researchSummary}

请生成完整草稿。`,
      },
    ];

    const result = await this.llm.chatJSON<{
      titles: string[];
      body: string;
      hashtags: string[];
      coverText: string;
      imagesSuggestions: string[];
      commentGuide: string;
    }>(messages, { temperature: 0.8, maxTokens: 4000 });

    return {
      id: generateId(),
      workspaceId,
      topicId: topic.id,
      platform: 'xiaohongshu',
      contentType: 'note',
      titles: result.titles,
      body: result.body,
      hashtags: result.hashtags,
      coverText: result.coverText,
      imagesSuggestions: result.imagesSuggestions,
      commentGuide: result.commentGuide,
      sourceIds: research.map(r => r.id),
      status: 'draft',
      createdAt: now(),
      updatedAt: now(),
    };
  }

  // ---- 辅助方法 ----

  private formatBrandForPrompt(brand: BrandProfile, product: Product): string {
    return [
      `品牌名: ${brand.name}`,
      `定位: ${brand.positioning}`,
      `语气: ${brand.tone}`,
      `人设: ${brand.persona}`,
      `目标客群: ${brand.targetAudience}`,
      brand.forbiddenWords.length > 0 ? `禁用词: ${brand.forbiddenWords.join(', ')}` : '',
      `产品: ${product.name}`,
      `卖点: ${product.sellingPoints.join(', ')}`,
      product.price ? `价格: ${product.price}` : '',
      `适用人群: ${product.targetUsers}`,
      product.restrictions ? `限制声明: ${product.restrictions}` : '',
    ].filter(Boolean).join('\n');
  }

  private formatResearchForPrompt(research: ResearchSource[]): string {
    return research.map((r, i) => {
      const metrics = r.metrics
        ? ` | 👍${r.metrics.likes ?? 0} 💬${r.metrics.comments ?? 0} ⭐${r.metrics.bookmarks ?? 0}`
        : '';
      return `[${i + 1}] ${r.title ?? ''}${metrics}\n${r.content?.slice(0, 200) ?? ''}`;
    }).join('\n---\n');
  }
}
