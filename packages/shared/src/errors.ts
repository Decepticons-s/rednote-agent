// ============================================================
// 统一错误码
// ============================================================

export class RednoteError extends Error {
  constructor(
    public code: ErrorCode,
    message: string,
    public retryable: boolean = false,
    public metadata?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'RednoteError';
  }
}

export type ErrorCode =
  // 浏览器
  | 'BROWSER_NOT_CONNECTED'
  | 'BROWSER_TIMEOUT'
  | 'BROWSER_NAVIGATION_FAILED'
  | 'BROWSER_SELECTOR_NOT_FOUND'
  | 'BROWSER_UPLOAD_FAILED'
  // 平台
  | 'PLATFORM_NOT_LOGGED_IN'
  | 'PLATFORM_LOGIN_EXPIRED'
  | 'PLATFORM_PAGE_CHANGED'
  | 'PLATFORM_RATE_LIMITED'
  | 'PLATFORM_CAPTCHA'
  | 'PLATFORM_UNSUPPORTED'
  // 内容
  | 'CONTENT_GENERATION_FAILED'
  | 'CONTENT_QA_BLOCKED'
  | 'CONTENT_INVALID_INPUT'
  // LLM
  | 'LLM_API_ERROR'
  | 'LLM_RATE_LIMITED'
  | 'LLM_INVALID_RESPONSE'
  // Flow/发布准备
  | 'FLOW_GENERATION_FAILED'
  | 'FLOW_DOWNLOAD_FAILED'
  | 'PUBLISH_PREP_FAILED'
  | 'PUBLISH_CONFIRM_REQUIRED'
  // 存储
  | 'STORAGE_READ_ERROR'
  | 'STORAGE_WRITE_ERROR'
  | 'STORAGE_NOT_FOUND'
  // 通用
  | 'UNKNOWN_ERROR';

export function isRetryable(code: ErrorCode): boolean {
  const retryableCodes: ErrorCode[] = [
    'BROWSER_TIMEOUT',
    'BROWSER_NAVIGATION_FAILED',
    'PLATFORM_RATE_LIMITED',
    'LLM_API_ERROR',
    'LLM_RATE_LIMITED',
  ];
  return retryableCodes.includes(code);
}
