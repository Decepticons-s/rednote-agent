// ============================================================
// Browser Runtime — 高级浏览器操作 API
// 封装 CDP 底层调用为业务友好的方法
// ============================================================

import { RednoteError, sleep, withTimeout, getCDPConfig } from '@rednote/shared';
import { CDPClient } from './cdp-client.js';

export interface BrowserOptions {
  host?: string;
  port?: number;
  defaultTimeout?: number;
}

export interface PageInfo {
  url: string;
  title: string;
}

export interface EvaluateResult<T = unknown> {
  value: T;
}

/**
 * 高级浏览器运行时
 * 提供导航、点击、输入、截图等页面操作
 */
export class BrowserRuntime {
  private cdp: CDPClient;
  private defaultTimeout: number;
  private operationLog: string[] = [];

  constructor(options?: BrowserOptions) {
    const config = getCDPConfig();
    const host = options?.host ?? config.host;
    const port = options?.port ?? config.port;
    this.defaultTimeout = options?.defaultTimeout ?? 10000;
    this.cdp = new CDPClient(host, port);
  }

  // ---- 连接 ----

  async connect(): Promise<void> {
    await this.cdp.connect();
    await this.cdp.send('Page.enable');
    await this.cdp.send('Runtime.enable');
    await this.cdp.send('DOM.enable');
    await this.cdp.send('Network.enable');
    this.log('浏览器已连接');
  }

  disconnect(): void {
    this.cdp.disconnect();
    this.log('浏览器已断开');
  }

  get connected(): boolean {
    return this.cdp.connected;
  }

  // ---- 导航 ----

  async navigate(url: string, waitMs?: number): Promise<void> {
    this.log(`导航到: ${url}`);
    await this.cdp.send('Page.navigate', { url });
    await this.waitForLoad(waitMs);
  }

  async waitForLoad(timeoutMs?: number): Promise<void> {
    const timeout = timeoutMs ?? this.defaultTimeout;
    await withTimeout(
      new Promise<void>((resolve) => {
        this.cdp.on('Page.loadEventFired', () => resolve());
      }),
      timeout,
      `页面加载超时 (${timeout}ms)`,
    );
    await sleep(500);
  }

  async getPageInfo(): Promise<PageInfo> {
    return this.evaluate<{ url: string; title: string }>(
      `({ url: document.location.href, title: document.title })`,
    );
  }

  async getCurrentUrl(): Promise<string> {
    const info = await this.getPageInfo();
    return info.url;
  }

  // ---- DOM 操作 ----

  async waitForSelector(selector: string, timeoutMs?: number): Promise<void> {
    const timeout = timeoutMs ?? this.defaultTimeout;
    const startTime = Date.now();

    while (Date.now() - startTime < timeout) {
      const found = await this.evaluate<boolean>(
        `!!document.querySelector(${JSON.stringify(selector)})`,
      );
      if (found) {
        this.log(`元素已出现: ${selector}`);
        return;
      }
      await sleep(200);
    }

    throw new RednoteError(
      'BROWSER_SELECTOR_NOT_FOUND',
      `等待元素超时: ${selector}`,
      true,
    );
  }

  async click(selector: string): Promise<void> {
    await this.waitForSelector(selector);
    await this.evaluate(`document.querySelector(${JSON.stringify(selector)})?.click()`);
    this.log(`点击: ${selector}`);
    await sleep(300);
  }

  async clickAndWait(selector: string, waitMs: number = 500): Promise<void> {
    await this.click(selector);
    await sleep(waitMs);
  }

  async clickFirstButtonByTexts(texts: string[]): Promise<boolean> {
    const clicked = await this.evaluate<boolean>(`
      (() => {
        const expected = ${JSON.stringify(texts)};
        const buttons = Array.from(document.querySelectorAll('button'));
        for (const btn of buttons) {
          const text = (btn.textContent || '').trim();
          if (!text) continue;
          if (expected.some(t => text.includes(t))) {
            btn.click();
            return true;
          }
        }
        return false;
      })();
    `);

    if (clicked) {
      this.log(`按文本点击按钮: ${texts.join('/')}`);
      await sleep(300);
    }

    return clicked;
  }

  async type(selector: string, text: string, clearFirst: boolean = true): Promise<void> {
    await this.waitForSelector(selector);

    if (clearFirst) {
      await this.evaluate(`
        (() => {
          const el = document.querySelector(${JSON.stringify(selector)});
          if (!el) return;
          if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
            el.value = '';
            el.dispatchEvent(new Event('input', { bubbles: true }));
          } else if (el instanceof HTMLElement) {
            el.textContent = '';
          }
        })();
      `);
    }

    for (const char of text) {
      await this.cdp.send('Input.dispatchKeyEvent', {
        type: 'keyDown',
        text: char,
        key: char,
      });
      await this.cdp.send('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key: char,
      });
      await sleep(30 + Math.random() * 50);
    }

    this.log(`输入文本到: ${selector} (${text.length} 字符)`);
  }

  async typeIntoElement(selector: string, text: string, clearFirst: boolean = true): Promise<void> {
    await this.waitForSelector(selector);

    await this.evaluate(`
      (() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return;

        const nextText = ${JSON.stringify(text)};
        const shouldClear = ${clearFirst ? 'true' : 'false'};

        if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
          if (shouldClear) el.value = '';
          el.focus();
          el.value = nextText;
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return;
        }

        if (el instanceof HTMLElement && el.isContentEditable) {
          el.focus();
          if (shouldClear) {
            document.execCommand('selectAll');
            document.execCommand('delete');
          }
          document.execCommand('insertText', false, nextText);
        }
      })();
    `);

    this.log(`直接填充元素: ${selector} (${text.length} 字符)`);
    await sleep(250);
  }

  async focusElement(selector: string): Promise<void> {
    await this.waitForSelector(selector);
    await this.evaluate(`
      (() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (el instanceof HTMLElement) el.focus();
      })();
    `);
    this.log(`聚焦元素: ${selector}`);
    await sleep(100);
  }

  async selectElementText(selector: string): Promise<void> {
    await this.waitForSelector(selector);
    await this.evaluate(`
      (() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return;

        if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
          el.focus();
          el.select();
          return;
        }

        if (el instanceof HTMLElement) {
          el.focus();
          const selection = window.getSelection();
          const range = document.createRange();
          range.selectNodeContents(el);
          selection?.removeAllRanges();
          selection?.addRange(range);
        }
      })();
    `);
    this.log(`选中文本: ${selector}`);
    await sleep(100);
  }

  async pressKey(key: string): Promise<void> {
    const keyCodeByKey: Record<string, number> = {
      Backspace: 8,
      Enter: 13,
      Escape: 27,
      Tab: 9,
    };
    const code = key.length === 1 ? `Key${key.toUpperCase()}` : key;
    const keyCode = keyCodeByKey[key] ?? (key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0);

    await this.cdp.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key,
      code,
      windowsVirtualKeyCode: keyCode,
      nativeVirtualKeyCode: keyCode,
    });
    await this.cdp.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key,
      code,
      windowsVirtualKeyCode: keyCode,
      nativeVirtualKeyCode: keyCode,
    });
    this.log(`按键: ${key}`);
    await sleep(100);
  }

  async insertText(text: string): Promise<void> {
    await this.cdp.send('Input.insertText', { text });
    this.log(`CDP 输入文本 (${text.length} 字符)`);
    await sleep(250);
  }

  async clickAt(x: number, y: number): Promise<void> {
    await this.cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x,
      y,
      button: 'none',
      buttons: 0,
      clickCount: 0,
    });
    await this.cdp.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x,
      y,
      button: 'left',
      buttons: 1,
      clickCount: 1,
    });
    await this.cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x,
      y,
      button: 'left',
      buttons: 0,
      clickCount: 1,
    });
    this.log(`坐标点击: ${Math.round(x)}, ${Math.round(y)}`);
    await sleep(300);
  }

  async clickElementCenter(selector: string): Promise<void> {
    await this.waitForSelector(selector);
    const point = await this.evaluate<{ x?: number; y?: number }>(`
      (() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return null;
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      })()
    `);

    if (typeof point?.x !== 'number' || typeof point?.y !== 'number') {
      throw new RednoteError('BROWSER_SELECTOR_NOT_FOUND', `元素不可点击: ${selector}`, true);
    }

    await this.clickAt(point.x, point.y);
  }

  async waitForText(text: string, timeoutMs?: number): Promise<void> {
    const timeout = timeoutMs ?? this.defaultTimeout;
    const start = Date.now();

    while (Date.now() - start < timeout) {
      const found = await this.evaluate<boolean>(
        `document.body?.innerText?.includes(${JSON.stringify(text)}) ?? false`,
      );
      if (found) return;
      await sleep(250);
    }

    throw new RednoteError('BROWSER_TIMEOUT', `等待文本超时: ${text}`, true);
  }

  async getFirstExistingSelector(selectors: string[]): Promise<string | null> {
    for (const selector of selectors) {
      const found = await this.evaluate<boolean>(
        `!!document.querySelector(${JSON.stringify(selector)})`,
      );
      if (found) return selector;
    }
    return null;
  }

  async findFirstSelector(selectors: string[]): Promise<string | null> {
    return this.getFirstExistingSelector(selectors);
  }

  async getTextContent(selector: string): Promise<string> {
    await this.waitForSelector(selector);
    return this.evaluate<string>(
      `document.querySelector(${JSON.stringify(selector)})?.textContent?.trim() ?? ''`,
    );
  }

  async getAttributeValue(selector: string, attribute: string): Promise<string> {
    await this.waitForSelector(selector);
    return this.evaluate<string>(
      `document.querySelector(${JSON.stringify(selector)})?.getAttribute(${JSON.stringify(attribute)}) ?? ''`,
    );
  }

  async querySelectorAll<T = Record<string, unknown>>(
    selector: string,
    extractFn: string,
  ): Promise<T[]> {
    return this.evaluate<T[]>(`
      Array.from(document.querySelectorAll(${JSON.stringify(selector)})).map(el => {
        ${extractFn}
      })
    `);
  }

  // ---- 文件操作 ----

  async uploadFile(selector: string, filePaths: string[]): Promise<void> {
    await this.waitForSelector(selector);

    const doc = await this.cdp.send('DOM.getDocument') as { root: { nodeId: number } };
    const node = await this.cdp.send('DOM.querySelector', {
      nodeId: doc.root.nodeId,
      selector,
    }) as { nodeId: number };

    if (!node.nodeId) {
      throw new RednoteError('BROWSER_SELECTOR_NOT_FOUND', `文件上传元素未找到: ${selector}`);
    }

    await this.cdp.send('DOM.setFileInputFiles', {
      nodeId: node.nodeId,
      files: filePaths,
    });

    this.log(`上传文件: ${filePaths.join(', ')}`);
    await sleep(1000);
  }

  // ---- 下载控制 ----

  async configureDownloads(downloadPath: string): Promise<void> {
    // CDP remote debugging blocks downloads by default — must explicitly enable
    try {
      await this.cdp.send('Browser.setDownloadBehavior', {
        behavior: 'allow',
        downloadPath,
        eventsEnabled: true,
      });
    } catch {
      // Fallback: some Chrome versions only support Page-level control
      try {
        await this.cdp.send('Page.setDownloadBehavior', {
          behavior: 'allow',
          downloadPath,
        });
      } catch (inner) {
        console.warn('[BrowserRuntime] 无法设置下载行为:', (inner as Error).message);
      }
    }
    this.log(`下载目录已配置: ${downloadPath}`);
  }

  /**
   * 从页面中直接提取最大 img 元素的图片数据（base64 PNG）
   * 当 CDP 下载不可用时作为 fallback
   */
  async extractLargestImageAsBase64(): Promise<string | null> {
    return this.evaluate<string | null>(`
      (() => {
        const imgs = Array.from(document.querySelectorAll('img'));
        if (imgs.length === 0) return null;

        // Find the largest visible image
        let largest = null;
        let maxArea = 0;
        for (const img of imgs) {
          const rect = img.getBoundingClientRect();
          const area = rect.width * rect.height;
          if (area > maxArea && rect.width > 100 && rect.height > 100) {
            maxArea = area;
            largest = img;
          }
        }
        if (!largest) return null;

        try {
          const canvas = document.createElement('canvas');
          canvas.width = largest.naturalWidth || largest.width;
          canvas.height = largest.naturalHeight || largest.height;
          const ctx = canvas.getContext('2d');
          if (!ctx) return null;
          ctx.drawImage(largest, 0, 0);
          return canvas.toDataURL('image/png').replace(/^data:image\\/png;base64,/, '');
        } catch {
          return null;
        }
      })()
    `);
  }

  // ---- 截图 ----

  async screenshot(): Promise<string> {
    const result = await this.cdp.send('Page.captureScreenshot', {
      format: 'png',
      quality: 80,
    }) as { data: string };

    this.log('已截图');
    return result.data;
  }

  async screenshotToFile(filePath: string): Promise<void> {
    const base64 = await this.screenshot();
    const { writeFileSync } = await import('node:fs');
    writeFileSync(filePath, Buffer.from(base64, 'base64'));
    this.log(`截图已保存: ${filePath}`);
  }

  // ---- JavaScript 执行 ----

  async evaluate<T = unknown>(expression: string): Promise<T> {
    const result = await this.cdp.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    }) as {
      result: { value: T; type: string; description?: string };
      exceptionDetails?: { text: string };
    };

    if (result.exceptionDetails) {
      throw new RednoteError(
        'BROWSER_NAVIGATION_FAILED',
        `JS 执行错误: ${result.exceptionDetails.text}`,
      );
    }

    return result.result.value;
  }

  // ---- 滚动 ----

  async scrollDown(distance: number = 500): Promise<void> {
    await this.evaluate(`window.scrollBy(0, ${distance})`);
    await sleep(500);
  }

  async scrollToBottom(): Promise<void> {
    await this.evaluate(`window.scrollTo(0, document.body.scrollHeight)`);
    await sleep(500);
  }

  async scrollToTop(): Promise<void> {
    await this.evaluate(`window.scrollTo(0, 0)`);
    await sleep(300);
  }

  // ---- 日志 ----

  private log(message: string): void {
    const entry = `[${new Date().toISOString()}] ${message}`;
    this.operationLog.push(entry);
    console.log(`[BrowserRuntime] ${message}`);
  }

  getOperationLog(): string[] {
    return [...this.operationLog];
  }

  clearOperationLog(): void {
    this.operationLog = [];
  }
}
