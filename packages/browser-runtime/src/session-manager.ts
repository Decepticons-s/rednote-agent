// ============================================================
// SessionManager — 多账号 CDP Browser Context 会话管理
// 在单个 Chrome 进程内为每个账号创建隔离的浏览器上下文
// ============================================================

import { getCDPConfig } from '@rednote/shared';

interface SessionManagerOptions {
  host?: string;
  port?: number;
}

interface ActiveContext {
  browserContextId: string;
  targetId: string;
  sessionId: string;
}

interface CookieItem {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires: number;
  size: number;
  httpOnly: boolean;
  secure: boolean;
  session: boolean;
  sameSite?: string;
  [key: string]: unknown;
}

export interface LoginCheckResult {
  loggedIn: boolean;
  username?: string;
  avatarUrl?: string;
}

/**
 * 管理多账号的 Chrome 浏览器会话
 * 通过 CDP BrowserContext 实现 Cookie 隔离
 */
export class SessionManager {
  private host: string;
  private port: number;
  private ws: WebSocket | null = null;
  private requestId = 0;
  private pendingRequests = new Map<number, {
    resolve: (value: unknown) => void;
    reject: (reason: unknown) => void;
  }>();
  private activeContexts = new Map<string, ActiveContext>();

  constructor(options?: SessionManagerOptions) {
    const config = getCDPConfig();
    this.host = options?.host ?? config.host;
    this.port = options?.port ?? config.port;
  }

  // ---- 连接 ----

  /**
   * 连接到 Chrome 的 Browser 级 WebSocket
   * 注意：这不是 Page 级连接，而是 Browser 级（用于管理 Context/Target）
   */
  async connect(): Promise<void> {
    const versionUrl = `http://${this.host}:${this.port}/json/version`;
    let versionData: { webSocketDebuggerUrl: string };

    try {
      const res = await fetch(versionUrl);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      versionData = await res.json() as typeof versionData;
    } catch (err) {
      console.warn(`[SessionManager] 无法连接 Chrome CDP (${versionUrl}): ${(err as Error).message}`);
      throw new Error(`Chrome 未运行或 CDP 端口 ${this.port} 不可用`);
    }

    const browserWsUrl = versionData.webSocketDebuggerUrl;
    if (!browserWsUrl) {
      throw new Error('无法获取 Browser WebSocket URL');
    }

    return new Promise<void>((resolve, reject) => {
      this.ws = new WebSocket(browserWsUrl);

      this.ws.onopen = () => {
        console.log(`[SessionManager] 已连接 Browser CDP: ${browserWsUrl}`);
        resolve();
      };

      this.ws.onerror = () => {
        reject(new Error('Browser WebSocket 连接失败'));
      };

      this.ws.onmessage = (event: MessageEvent) => {
        const data = JSON.parse(String(event.data)) as {
          id?: number;
          result?: Record<string, unknown>;
          error?: { code: number; message: string };
          method?: string;
          params?: Record<string, unknown>;
          sessionId?: string;
        };

        if (data.id !== undefined) {
          const pending = this.pendingRequests.get(data.id);
          if (pending) {
            this.pendingRequests.delete(data.id);
            if (data.error) {
              pending.reject(new Error(`CDP: ${data.error.message}`));
            } else {
              pending.resolve(data.result ?? {});
            }
          }
        }
      };

      this.ws.onclose = () => {
        console.log('[SessionManager] Browser CDP 连接已断开');
        this.ws = null;
      };
    });
  }

  get connected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  /**
   * 确保已连接（自动重连）
   */
  async ensureConnected(): Promise<void> {
    if (!this.connected) {
      await this.connect();
    }
  }

  // ---- CDP 通信 ----

  private async send(method: string, params?: Record<string, unknown>, sessionId?: string): Promise<Record<string, unknown>> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('SessionManager 未连接');
    }

    const id = ++this.requestId;
    const message: Record<string, unknown> = { id, method, params: params ?? {} };
    if (sessionId) message['sessionId'] = sessionId;

    return new Promise((resolve, reject) => {
      this.pendingRequests.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.ws!.send(JSON.stringify(message));
    });
  }

  // ---- 账号登录 ----

  /**
   * 为账号打开 XHS 登录页面（在隔离的 Browser Context 中）
   */
  async openLoginPage(accountId: string): Promise<void> {
    await this.ensureConnected();

    // 如果已有活跃 context，先销毁
    if (this.activeContexts.has(accountId)) {
      await this.destroyContext(accountId);
    }

    // 创建隔离的 Browser Context
    const ctxResult = await this.send('Target.createBrowserContext', {
      disposeOnDetach: false,
    });
    const browserContextId = ctxResult['browserContextId'] as string;

    // 在该 Context 中创建新标签页（不用 newWindow 以确保 context 隔离生效）
    const targetResult = await this.send('Target.createTarget', {
      url: 'https://www.xiaohongshu.com/explore',
      browserContextId,
    });
    const targetId = targetResult['targetId'] as string;

    // 附加到目标（flat session 模式）
    const attachResult = await this.send('Target.attachToTarget', {
      targetId,
      flatten: true,
    });
    const sessionId = attachResult['sessionId'] as string;

    // 启用必要的 CDP 域
    await this.send('Page.enable', {}, sessionId);
    await this.send('Network.enable', {}, sessionId);
    await this.send('Runtime.enable', {}, sessionId);

    // 将窗口置于最前
    try {
      await this.send('Page.bringToFront', {}, sessionId);
    } catch { /* some Chrome versions don't support this */ }

    this.activeContexts.set(accountId, { browserContextId, targetId, sessionId });
    console.log(`[SessionManager] 已为账号 ${accountId} 打开登录页 (context=${browserContextId})`);
  }

  /**
   * 检查账号是否已在 XHS 登录
   */
  async checkLoginStatus(accountId: string): Promise<LoginCheckResult> {
    const ctx = this.activeContexts.get(accountId);
    if (!ctx) {
      console.log(`[SessionManager] checkLoginStatus: 没有 context (accountId=${accountId})`);
      return { loggedIn: false };
    }

    try {
      // ── 方法1 (最可靠): 通过 CDP Network.getCookies 检查 httpOnly cookie ──
      // document.cookie 看不到 httpOnly 的 web_session / customer-sso-sid
      let hasWebSession = false;
      let hasSSO = false;
      try {
        const cookieResult = await this.send('Network.getCookies', {
          urls: ['https://www.xiaohongshu.com'],
        }, ctx.sessionId);
        const cdpCookies = (cookieResult['cookies'] ?? []) as CookieItem[];
        for (const c of cdpCookies) {
          if (c.name === 'web_session' && c.value) hasWebSession = true;
          if (c.name === 'customer-sso-sid' && c.value) hasSSO = true;
          if (c.name === 'galaxy_creator_session_id' && c.value) hasSSO = true;
        }
        console.log(`[SessionManager] CDP Cookie 检查: web_session=${hasWebSession}, sso=${hasSSO}, total=${cdpCookies.length}`);
      } catch (err) {
        console.log(`[SessionManager] CDP Cookie 检查失败: ${(err as Error).message}`);
      }

      // ── 方法2: DOM 检查 + selfinfo API ──
      const detectResult = await this.send('Runtime.evaluate', {
        expression: `
          (async () => {
            try {
              // 检查登录按钮是否在页面上（未登录时显示）
              const loginBtnSelectors = [
                '.login-btn', '[class*="LoginBtn"]', '[class*="login-button"]',
                'button[class*="login"]', '[class*="sign-in"]',
              ];
              const hasLoginBtn = loginBtnSelectors.some(sel => !!document.querySelector(sel));
              
              // 检查用户相关的链接（个人主页链接 = 已登录）
              const profileLink = document.querySelector('a[href*="/user/profile/"]');
              const hasProfileLink = !!profileLink;
              const profileHref = profileLink?.getAttribute?.('href') || '';

              // 尝试 selfinfo API 获取用户名
              let nickname = '';
              let avatar = '';
              try {
                const resp = await fetch('/api/sns/web/v1/user/selfinfo', { credentials: 'include' });
                if (resp.ok) {
                  const text = await resp.text();
                  if (text.startsWith('{')) {
                    const data = JSON.parse(text);
                    if (data?.data?.nickname) {
                      nickname = data.data.nickname;
                      avatar = data.data.imageb || data.data.image || '';
                    }
                  }
                }
              } catch {}

              return JSON.stringify({
                hasLoginBtn,
                hasProfileLink,
                profileHref,
                nickname,
                avatar,
              });
            } catch (e) {
              return JSON.stringify({ error: e.message });
            }
          })()
        `,
        returnByValue: true,
        awaitPromise: true,
      }, ctx.sessionId);

      const val = (detectResult['result'] as Record<string, unknown>)?.['value'];

      let nickname = '';
      let avatar = '';
      let hasLoginBtn = true;
      let hasProfileLink = false;

      if (typeof val === 'string') {
        const info = JSON.parse(val) as {
          hasLoginBtn?: boolean;
          hasProfileLink?: boolean;
          profileHref?: string;
          nickname?: string;
          avatar?: string;
          error?: string;
        };
        if (!info.error) {
          hasLoginBtn = !!info.hasLoginBtn;
          hasProfileLink = !!info.hasProfileLink;
          nickname = info.nickname || '';
          avatar = info.avatar || '';
        }
      }

      // 综合判断（注意：web_session 是给所有访客的会话 cookie，不代表已登录！）
      // 可靠的登录信号：
      // - customer-sso-sid cookie 存在 = 已通过 SSO 登录
      // - selfinfo API 返回了 nickname = 确认已登录
      // - 登录按钮不在页面上 = 用户已登录（登录后按钮消失）
      const isLoggedIn = hasSSO || !!nickname || (!hasLoginBtn && hasProfileLink);
      
      console.log(`[SessionManager] 登录检测: loggedIn=${isLoggedIn} (sso=${hasSSO}, nickname=${nickname || 'N/A'}, loginBtn=${hasLoginBtn}, profileLink=${hasProfileLink})`);

      return {
        loggedIn: isLoggedIn,
        username: nickname || undefined,
        avatarUrl: avatar || undefined,
      };
    } catch (err) {
      console.warn(`[SessionManager] 检查登录状态失败: ${(err as Error).message}`);
      return { loggedIn: false };
    }
  }

  /**
   * 导航到指定 URL 并等待页面加载完成
   */
  async navigateAndWait(accountId: string, url: string): Promise<void> {
    const ctx = this.activeContexts.get(accountId);
    if (!ctx) throw new Error(`账号 ${accountId} 没有活跃的登录会话`);

    await this.send('Page.navigate', { url }, ctx.sessionId);
    
    // 等待页面加载完成（最多 8 秒）
    await new Promise<void>((resolve) => {
      let resolved = false;
      const timeout = setTimeout(() => {
        if (!resolved) { resolved = true; resolve(); }
      }, 8000);

      // 监听 loadEventFired
      const handler = (event: Record<string, unknown>) => {
        if (!resolved && (event as { method?: string })?.method === 'Page.loadEventFired') {
          resolved = true;
          clearTimeout(timeout);
          setTimeout(resolve, 1000); // 额外等 1 秒让 JS 执行完
        }
      };
      
      // 简单等待方案：直接等 3 秒
      setTimeout(() => {
        if (!resolved) { resolved = true; clearTimeout(timeout); resolve(); }
      }, 3000);
    });
  }

  /**
   * 从当前页面提取用户信息（用户名、头像）
   * 使用多种方法层层降级
   */
  async extractUserInfo(accountId: string): Promise<{ username?: string; avatarUrl?: string; userId?: string }> {
    const ctx = this.activeContexts.get(accountId);
    if (!ctx) return {};

    try {
      const result = await this.send('Runtime.evaluate', {
        expression: `
          (async () => {
            try {
              let username = '';
              let avatar = '';
              let userId = '';
              
              // Vue ref 解包工具
              const unwrap = (v) => v?._value ?? v;
              
              // 方法1: 从 __INITIAL_STATE__ 获取（XHS 用 Vue ref，需要 ._value 解包）
              const s = window.__INITIAL_STATE__;
              if (s?.user) {
                // 先获取 userId（explore 和 profile 页都有）
                const userInfo = unwrap(s.user.userInfo);
                if (userInfo?.userId) userId = userInfo.userId;
                if (userInfo?.nickname) {
                  username = userInfo.nickname;
                  avatar = userInfo.imageb || userInfo.image || '';
                }
                
                // 从 userPageData 获取（个人主页上有）
                if (!username) {
                  const pageData = unwrap(s.user.userPageData);
                  if (pageData?.basicInfo?.nickname) {
                    username = pageData.basicInfo.nickname;
                    avatar = pageData.basicInfo.imageb || pageData.basicInfo.image || '';
                    userId = userId || pageData.id || '';
                  } else if (pageData?.nickname) {
                    username = pageData.nickname;
                    userId = userId || pageData.id || '';
                  }
                }
                
                // 深度搜索（解包后再找）
                if (!username) {
                  for (const key of Object.keys(s.user)) {
                    const v = unwrap(s.user[key]);
                    if (v && typeof v === 'object' && v.nickname) {
                      username = v.nickname;
                      avatar = avatar || v.imageb || v.image || '';
                      break;
                    }
                  }
                }
              }
              
              if (username) return JSON.stringify({ username, avatar, userId });
              
              // 方法2: 页面标题（个人主页: "用户名 - 小红书"）
              const title = document.title;
              if (title && title.includes(' - 小红书') && !title.startsWith('小红书')) {
                const extracted = title.split(' - 小红书')[0].trim();
                if (extracted && extracted !== '探索' && extracted.length < 30) {
                  return JSON.stringify({ username: extracted, avatar: '', userId });
                }
              }
              
              // 方法3: DOM 选择器（在个人主页上验证有效）
              const nameSelectors = [
                '.user-name', '.user-nickname',
                '[class*="nickname"]', '[class*="UserName"]', '[class*="user-name"]',
                '.info .name', '.basic-info .name',
                '.user-info .name-text', '.user-info-box .name',
              ];
              for (const sel of nameSelectors) {
                const el = document.querySelector(sel);
                const text = el?.textContent?.trim();
                if (text && text.length > 0 && text.length < 30) {
                  const avatarEl = document.querySelector('[class*="avatar"] img, [class*="Avatar"] img');
                  return JSON.stringify({
                    username: text,
                    avatar: avatarEl?.getAttribute?.('src') || '',
                    userId,
                  });
                }
              }
              
              // 方法4: 从侧边栏 profile 链接提取 userId
              if (!userId) {
                const profileLink = document.querySelector('a[href*="/user/profile/"]');
                const href = profileLink?.getAttribute?.('href') || '';
                const um = href.match(/\/user\/profile\/([a-f0-9]+)/);
                if (um) userId = um[1];
              }
              
              // 方法5: selfinfo API（通常被反爬拦截，最后尝试）
              try {
                const resp = await fetch('/api/sns/web/v1/user/selfinfo', { credentials: 'include' });
                if (resp.ok) {
                  const text = await resp.text();
                  if (text.startsWith('{')) {
                    const data = JSON.parse(text);
                    if (data?.data?.nickname) {
                      return JSON.stringify({
                        username: data.data.nickname,
                        avatar: data.data.imageb || data.data.image || '',
                        userId: userId || data.data.user_id || '',
                      });
                    }
                  }
                }
              } catch {}
              
              return JSON.stringify({ username: '', avatar: '', userId });
            } catch (e) { return JSON.stringify({ error: e.message }); }
          })()
        `,
        returnByValue: true,
        awaitPromise: true,
      }, ctx.sessionId);

      const val = (result['result'] as Record<string, unknown>)?.['value'];
      if (typeof val === 'string' && val.length > 2) {
        const info = JSON.parse(val) as { username?: string; avatar?: string; userId?: string };
        console.log(`[SessionManager] 提取用户信息: ${JSON.stringify(info)}`);
        return { username: info.username || undefined, avatarUrl: info.avatar || undefined, userId: info.userId || undefined };
      }

    } catch (err) {
      console.log(`[SessionManager] 提取用户信息失败: ${(err as Error).message}`);
    }
    return {};
  }

  /**
   * 捕获当前 Context 中的所有 XHS Cookie
   */
  async captureCookies(accountId: string): Promise<{ cookies: string; username?: string }> {
    const ctx = this.activeContexts.get(accountId);
    if (!ctx) throw new Error(`账号 ${accountId} 没有活跃的登录会话`);

    const cookieResult = await this.send('Network.getCookies', {
      urls: [
        'https://www.xiaohongshu.com',
        'https://creator.xiaohongshu.com',
        'https://edith.xiaohongshu.com',
        'https://www.xiaohongshu.com/explore',
      ],
    }, ctx.sessionId);

    const cookies = (cookieResult['cookies'] ?? []) as CookieItem[];
    const status = await this.checkLoginStatus(accountId);

    console.log(`[SessionManager] 捕获了 ${cookies.length} 个 Cookie (账号=${accountId}, 用户=${status.username ?? 'unknown'})`);

    return {
      cookies: JSON.stringify(cookies),
      username: status.username,
    };
  }

  /**
   * 向指定 Context 注入保存的 Cookie（用于恢复会话）
   */
  async restoreCookies(accountId: string, cookiesJson: string): Promise<void> {
    let ctx = this.activeContexts.get(accountId);
    if (!ctx) {
      // 先创建一个空白 Context
      await this.openLoginPage(accountId);
      ctx = this.activeContexts.get(accountId)!;
      // 等待页面加载
      await new Promise(r => setTimeout(r, 1000));
    }

    const cookies = JSON.parse(cookiesJson) as CookieItem[];
    let injected = 0;

    for (const cookie of cookies) {
      try {
        await this.send('Network.setCookie', {
          name: cookie.name,
          value: cookie.value,
          domain: cookie.domain,
          path: cookie.path || '/',
          secure: cookie.secure ?? false,
          httpOnly: cookie.httpOnly ?? false,
          sameSite: cookie.sameSite || undefined,
          expires: cookie.expires > 0 ? cookie.expires : undefined,
        }, ctx.sessionId);
        injected++;
      } catch {
        // 某些 Cookie 可能设置失败（如已过期），忽略
      }
    }

    console.log(`[SessionManager] 已注入 ${injected}/${cookies.length} 个 Cookie (账号=${accountId})`);
  }

  /**
   * 验证保存的 Cookie 是否仍有效
   */
  async verifySession(accountId: string, cookiesJson: string): Promise<LoginCheckResult> {
    try {
      await this.ensureConnected();

      // 创建临时 Context 并注入 Cookie
      await this.restoreCookies(accountId, cookiesJson);
      const ctx = this.activeContexts.get(accountId)!;

      // 导航到 XHS 检查登录态
      await this.send('Page.navigate', {
        url: 'https://www.xiaohongshu.com',
      }, ctx.sessionId);

      // 等待页面加载
      await new Promise(r => setTimeout(r, 5000));

      const result = await this.checkLoginStatus(accountId);

      // 清理
      await this.destroyContext(accountId);

      return result;
    } catch (err) {
      console.warn(`[SessionManager] 验证会话失败: ${(err as Error).message}`);
      return { loggedIn: false };
    }
  }

  // ---- Context 管理 ----

  /**
   * 销毁指定账号的 Browser Context
   */
  async destroyContext(accountId: string): Promise<void> {
    const ctx = this.activeContexts.get(accountId);
    if (!ctx) return;

    try {
      await this.send('Target.closeTarget', { targetId: ctx.targetId });
    } catch { /* ignore */ }

    try {
      await this.send('Target.disposeBrowserContext', {
        browserContextId: ctx.browserContextId,
      });
    } catch { /* ignore */ }

    this.activeContexts.delete(accountId);
    console.log(`[SessionManager] 已销毁账号 ${accountId} 的 Context`);
  }

  /**
   * 获取活跃的 Context 信息
   */
  getActiveContext(accountId: string): ActiveContext | undefined {
    return this.activeContexts.get(accountId);
  }

  /**
   * 断开连接并清理所有 Context
   */
  disconnect(): void {
    for (const [accountId] of this.activeContexts) {
      this.destroyContext(accountId).catch(() => {});
    }

    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.pendingRequests.clear();
  }
}
