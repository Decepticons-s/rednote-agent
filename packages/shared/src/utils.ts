import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * 生成唯一 ID
 */
export function generateId(): string {
  return randomUUID();
}

/**
 * 获取当前 ISO 时间戳
 */
export function now(): string {
  return new Date().toISOString();
}

/**
 * 安全解析 JSON，失败返回 null
 */
export function safeParseJSON<T = unknown>(text: string): T | null {
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

/**
 * 从 .env 文件加载环境变量（简单实现，不覆盖已有值）
 */
export function loadEnv(envPath?: string): void {
  const filePath = envPath ?? resolve(process.cwd(), '.env');
  let content: string;
  try {
    content = readFileSync(filePath, 'utf-8');
  } catch {
    return; // .env 不存在时静默跳过
  }
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex === -1) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    const value = trimmed.slice(eqIndex + 1).trim();
    if (!process.env[key]) {
      process.env[key] = value;
    }
  }
}

/**
 * 读取 LLM 配置
 */
export function getLLMConfig() {
  return {
    apiBase: process.env['LLM_API_BASE'] ?? 'http://127.0.0.1:8080/v1',
    model: process.env['LLM_MODEL'] ?? 'gpt-5.4',
    thinking: process.env['LLM_THINKING'] ?? 'xHigh',
    apiKey: process.env['LLM_API_KEY'] ?? '',
  };
}

/**
 * 读取 CDP 配置
 */
export function getCDPConfig() {
  return {
    host: process.env['CDP_HOST'] ?? '127.0.0.1',
    port: parseInt(process.env['CDP_PORT'] ?? '9000', 10),
  };
}

/**
 * 延迟指定毫秒
 */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 带超时的 Promise
 */
export function withTimeout<T>(promise: Promise<T>, ms: number, message?: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(message ?? `Operation timed out after ${ms}ms`)),
      ms,
    );
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}
