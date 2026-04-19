// ============================================================
// Browser Runtime — 原生 CDP 连接层
// 使用 Node.js 内置 WebSocket 连接 Chrome DevTools Protocol
// ============================================================

import { RednoteError } from '@rednote/shared';

interface CDPResponse {
  id: number;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

interface CDPEvent {
  method: string;
  params?: Record<string, unknown>;
}

/**
 * 低级 CDP WebSocket 客户端
 * 直接与 Chrome DevTools Protocol 通信
 */
export class CDPClient {
  private ws: WebSocket | null = null;
  private requestId = 0;
  private pendingRequests = new Map<number, {
    resolve: (value: unknown) => void;
    reject: (reason: unknown) => void;
  }>();
  private eventListeners = new Map<string, Set<(params: Record<string, unknown>) => void>>();

  constructor(
    private host: string = '127.0.0.1',
    private port: number = 9000,
  ) {}

  /**
   * 连接到 Chrome CDP 页面目标
   */
  async connect(): Promise<void> {
    // 1. 获取页面列表
    const pagesUrl = `http://${this.host}:${this.port}/json/list`;
    const pagesResponse = await fetch(pagesUrl);
    if (!pagesResponse.ok) {
      throw new RednoteError('BROWSER_NOT_CONNECTED', `无法连接 CDP: ${pagesResponse.statusText}`);
    }
    let pages = await pagesResponse.json() as Array<{
      id: string;
      type: string;
      webSocketDebuggerUrl: string;
      url: string;
      title: string;
    }>;

    // 优先连接第一个 page 类型的目标
    let targetPage = pages.find(p => p.type === 'page');

    // 如果没有页面，创建一个新的
    if (!targetPage) {
      console.log('[CDP] 没有可用页面，正在创建新标签页...');
      const newPageResponse = await fetch(`http://${this.host}:${this.port}/json/new?about:blank`, {
        method: 'PUT',
      });
      if (!newPageResponse.ok) {
        throw new RednoteError('BROWSER_NOT_CONNECTED', '无法创建新标签页');
      }
      targetPage = await newPageResponse.json() as typeof pages[0];
    }

    const targetWsUrl = targetPage.webSocketDebuggerUrl;
    if (!targetWsUrl) {
      throw new RednoteError('BROWSER_NOT_CONNECTED', '无法获取页面 WebSocket URL');
    }

    // 2. WebSocket 连接
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(targetWsUrl);

      this.ws.onopen = () => {
        console.log('[CDP] 已连接页面:', targetWsUrl);
        resolve();
      };

      this.ws.onerror = (_event: Event) => {
        reject(new RednoteError('BROWSER_NOT_CONNECTED', `WebSocket 连接失败`));
      };

      this.ws.onmessage = (event: MessageEvent) => {
        const data = JSON.parse(String(event.data)) as CDPResponse & CDPEvent;

        // 响应
        if (data.id !== undefined) {
          const pending = this.pendingRequests.get(data.id);
          if (pending) {
            this.pendingRequests.delete(data.id);
            if (data.error) {
              pending.reject(new RednoteError('BROWSER_NAVIGATION_FAILED', data.error.message));
            } else {
              pending.resolve(data.result);
            }
          }
        }

        // 事件
        if (data.method) {
          const listeners = this.eventListeners.get(data.method);
          if (listeners) {
            for (const listener of listeners) {
              listener(data.params ?? {});
            }
          }
        }
      };

      this.ws.onclose = () => {
        console.log('[CDP] 连接已断开');
        this.ws = null;
      };
    });
  }

  /**
   * 发送 CDP 命令
   */
  async send(method: string, params?: Record<string, unknown>): Promise<unknown> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new RednoteError('BROWSER_NOT_CONNECTED', 'CDP 未连接');
    }

    const id = ++this.requestId;
    const message = JSON.stringify({ id, method, params });

    return new Promise((resolve, reject) => {
      this.pendingRequests.set(id, { resolve, reject });
      this.ws!.send(message);
    });
  }

  /**
   * 监听 CDP 事件
   */
  on(event: string, callback: (params: Record<string, unknown>) => void): void {
    if (!this.eventListeners.has(event)) {
      this.eventListeners.set(event, new Set());
    }
    this.eventListeners.get(event)!.add(callback);
  }

  /**
   * 断开连接
   */
  disconnect(): void {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.pendingRequests.clear();
    this.eventListeners.clear();
  }

  get connected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }
}
