// ============================================================
// LLM Client — 调用 sub2api GPT-5.4
// OpenAI 兼容 API 封装
// ============================================================

import { RednoteError, getLLMConfig, safeParseJSON } from '@rednote/shared';
import type { LLMConfig } from '@rednote/shared';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LLMResponse {
  content: string;
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
}

/**
 * LLM 客户端
 * 连接用户本地 sub2api 的 GPT-5.4
 */
export class LLMClient {
  private config: LLMConfig;

  constructor(config?: Partial<LLMConfig>) {
    const defaultConfig = getLLMConfig();
    this.config = {
      apiBase: config?.apiBase ?? defaultConfig.apiBase,
      model: config?.model ?? defaultConfig.model,
      thinking: config?.thinking ?? defaultConfig.thinking,
      apiKey: config?.apiKey ?? defaultConfig.apiKey,
    };
  }

  async chat(messages: ChatMessage[], options?: {
    temperature?: number;
    maxTokens?: number;
    jsonMode?: boolean;
  }): Promise<LLMResponse> {
    const url = `${this.config.apiBase}/chat/completions`;

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (this.config.apiKey) {
      headers['Authorization'] = `Bearer ${this.config.apiKey}`;
    }

    const body: Record<string, unknown> = {
      model: this.config.model,
      messages,
      temperature: options?.temperature ?? 0.7,
      max_tokens: options?.maxTokens ?? 4096,
    };

    // 思考深度参数（sub2api 扩展）
    if (this.config.thinking) {
      body['thinking'] = { type: this.config.thinking };
    }

    // JSON mode
    if (options?.jsonMode) {
      body['response_format'] = { type: 'json_object' };
    }

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new RednoteError(
          'LLM_API_ERROR',
          `LLM API 错误 (${response.status}): ${errorText}`,
          true,
        );
      }

      const data = await response.json() as {
        choices: Array<{ message: { content: string } }>;
        usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
      };

      const content = data.choices?.[0]?.message?.content ?? '';
      const usage = data.usage ? {
        promptTokens: data.usage.prompt_tokens,
        completionTokens: data.usage.completion_tokens,
        totalTokens: data.usage.total_tokens,
      } : undefined;

      return { content, usage };
    } catch (error) {
      if (error instanceof RednoteError) throw error;
      throw new RednoteError(
        'LLM_API_ERROR',
        `LLM 请求失败: ${(error as Error).message}`,
        true,
      );
    }
  }

  /**
   * 聊天并解析 JSON 响应
   */
  async chatJSON<T = unknown>(messages: ChatMessage[], options?: {
    temperature?: number;
    maxTokens?: number;
  }): Promise<T> {
    const response = await this.chat(messages, { ...options, jsonMode: true });
    const parsed = safeParseJSON<T>(response.content);
    if (parsed === null) {
      // 尝试从 markdown 代码块中提取 JSON
      const jsonMatch = response.content.match(/```(?:json)?\s*([\s\S]*?)```/);
      if (jsonMatch) {
        const retryParsed = safeParseJSON<T>(jsonMatch[1].trim());
        if (retryParsed !== null) return retryParsed;
      }
      throw new RednoteError('LLM_INVALID_RESPONSE', 'LLM 返回了无效的 JSON');
    }
    return parsed;
  }
}
