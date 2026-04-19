import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { BBBrowserClient } from '../../../packages/browser-runtime/src/bb-browser.js';
import { SessionManager } from '../../../packages/browser-runtime/src/session-manager.js';
import { XiaohongshuAdapter } from '../../../packages/platform-adapters/src/xiaohongshu/adapter.js';
import { ContentEngine } from '../../../packages/content-engine/src/engine.js';
import { PolicyChecker } from '../../../packages/policy/src/checker.js';
import { StorageService } from '../../../packages/storage/src/storage.js';
import { loadEnv, generateId, now } from '../../../packages/shared/src/utils.js';
import type { BrandProfile, Product, ResearchSource, Topic, Draft, AccountGroup, Account } from '../../../packages/shared/src/types.js';

import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { publishPrepareService } from './publish/index.js';
import type { PreparePublishRequest, RetryImageRequest } from './publish/index.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(__dirname, '../../..');

function findBBBrowser(): string {
  const candidates = [
    process.env.BB_BROWSER_BIN,
    resolve(projectRoot, '.global-npm/bin/bb-browser'),
    resolve(projectRoot, 'node_modules/.bin/bb-browser'),
    'bb-browser',
  ].filter(Boolean) as string[];

  for (const bin of candidates) {
    if (bin === 'bb-browser' || existsSync(bin)) return bin;
  }

  return 'bb-browser';
}

loadEnv(resolve(projectRoot, '.env'));

const dataDir = resolve(projectRoot, process.env.DATA_DIR ?? 'data');
const storage = new StorageService(dataDir);
const bbBin = findBBBrowser();

// 记录每个账号的登录开始时间，用于防止轮询过早检测
const loginStartTimes = new Map<string, number>();
const loginProcessing = new Set<string>(); // 防止并发 poll 干扰用户名提取
const loginResults = new Map<string, { username: string; error?: string }>(); // 后台提取完成后的结果

function findBBHome(): string | undefined {
  if (process.env.BB_HOME) return process.env.BB_HOME;
  const realHome = resolve(process.env.HOME ?? '', '.bb-browser');
  if (existsSync(realHome)) return realHome;
  return undefined;
}

const bbHome = findBBHome();
console.log(`[API] bb-browser binary: ${bbBin}`);
console.log(`[API] BB_HOME: ${bbHome ?? '(not set)'}`);
const bb = new BBBrowserClient({ bin: bbBin, bbHome });
const workspace = storage.getDefaultWorkspace();
const adapter = new XiaohongshuAdapter(workspace.id, bb);
const engine = new ContentEngine();
const policy = new PolicyChecker();

// ── SessionManager: 延迟初始化（首次登录时创建） ──
let sessionManager: SessionManager | null = null;
async function getSessionManager(): Promise<SessionManager> {
  if (!sessionManager) {
    sessionManager = new SessionManager();
    await sessionManager.connect();
  } else if (!sessionManager.connected) {
    await sessionManager.connect();
  }
  return sessionManager;
}

// ── 多账号: 业务线/账号信息 ──
const allGroups = storage.getAccountGroups(workspace.id);
const allAccounts = storage.getAccounts(workspace.id);
const defaultAccount = storage.getDefaultAccount(workspace.id);
const defaultGroupId = allGroups[0]?.id ?? null;
const defaultAccountId = defaultAccount?.id ?? null;

console.log(`[API] 多账号: ${allGroups.length} 个业务线, ${allAccounts.length} 个账号, 默认业务线=${defaultGroupId}, 默认账号=${defaultAccountId}`);

// ── Session state: 按 groupId/accountId 隔离 ──
// 结构: groupSessions[groupId] = { sources, topics, brand, product }
//       accountDrafts[accountId] = Draft[]
interface GroupSession {
  sources: ResearchSource[];
  topics: Topic[];
  brand: BrandProfile | null;
  product: Product | null;
}

const groupSessions = new Map<string, GroupSession>();
const accountDrafts = new Map<string, Draft[]>();

// 初始化所有 group/account 的 session
for (const group of allGroups) {
  groupSessions.set(group.id, {
    sources: storage.getResearchSources(workspace.id, 200, group.id),
    topics: storage.getTopics(workspace.id, 50, group.id),
    brand: storage.getBrandProfileByGroup(group.id) ?? storage.getBrandProfile(workspace.id),
    product: storage.getProductByGroup(group.id) ?? storage.getProduct(workspace.id),
  });
}
for (const account of allAccounts) {
  accountDrafts.set(account.id, storage.getDrafts(workspace.id, account.id));
}

// 向后兼容：如果直接访问无 groupId/accountId 的 API，使用默认值
function resolveGroupId(params: { groupId?: string } | null): string {
  return params?.groupId ?? defaultGroupId ?? '';
}
function resolveAccountId(params: { accountId?: string } | null): string {
  return params?.accountId ?? defaultAccountId ?? '';
}
function getGroupSession(groupId: string): GroupSession {
  if (!groupSessions.has(groupId)) {
    groupSessions.set(groupId, {
      sources: storage.getResearchSources(workspace.id, 200, groupId),
      topics: storage.getTopics(workspace.id, 50, groupId),
      brand: storage.getBrandProfileByGroup(groupId),
      product: storage.getProductByGroup(groupId),
    });
  }
  return groupSessions.get(groupId)!;
}

console.log(`[API] Session 已初始化: ${groupSessions.size} groups, ${accountDrafts.size} accounts`);

function cors(res: ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function json(res: ServerResponse, data: unknown, status = 200): void {
  cors(res);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function error(res: ServerResponse, message: string, status = 500): void {
  json(res, { error: message }, status);
}

async function readBody<T = unknown>(req: IncomingMessage): Promise<T> {
  return new Promise((resolveBody, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      try {
        resolveBody(JSON.parse(Buffer.concat(chunks).toString()) as T);
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
  const path = url.pathname;
  const method = req.method?.toUpperCase();

  if (method === 'OPTIONS') {
    cors(res);
    res.writeHead(204);
    res.end();
    return;
  }

  try {
    if (method === 'GET' && path === '/api/status') {
      const daemonOk = await bb.isRunning();
      const totalSources = [...groupSessions.values()].reduce((n, g) => n + g.sources.length, 0);
      const totalTopics = [...groupSessions.values()].reduce((n, g) => n + g.topics.length, 0);
      const totalDrafts = [...accountDrafts.values()].reduce((n, a) => n + a.length, 0);
      json(res, {
        daemon: daemonOk,
        sources: totalSources,
        topics: totalTopics,
        drafts: totalDrafts,
        groups: allGroups.length,
        accounts: allAccounts.length,
      });
      return;
    }

    // ── 业务线 CRUD ──

    if (method === 'GET' && path === '/api/groups') {
      const groups = storage.getAccountGroups(workspace.id);
      const accounts = storage.getAccounts(workspace.id);
      json(res, { groups, accounts });
      return;
    }

    if (method === 'POST' && path === '/api/groups') {
      const body = await readBody<{ name: string; description?: string; color?: string }>(req);
      const group = storage.createAccountGroup(workspace.id, body.name, body.description, body.color);
      allGroups.push(group);
      groupSessions.set(group.id, { sources: [], topics: [], brand: null, product: null });
      console.log(`[API] 创建业务线: ${group.name} (${group.id})`);
      json(res, group);
      return;
    }

    if (method === 'PUT' && /^\/api\/groups\/[^/]+$/.test(path)) {
      const groupId = path.split('/api/groups/')[1];
      const body = await readBody<{ name?: string; description?: string; color?: string }>(req);
      const ok = storage.updateAccountGroup(groupId, body);
      json(res, { ok });
      return;
    }

    if (method === 'DELETE' && /^\/api\/groups\/[^/]+$/.test(path)) {
      const groupId = path.split('/api/groups/')[1];
      const ok = storage.deleteAccountGroup(groupId);
      if (ok) {
        groupSessions.delete(groupId);
        const idx = allGroups.findIndex(g => g.id === groupId);
        if (idx >= 0) allGroups.splice(idx, 1);
      }
      json(res, { ok });
      return;
    }

    // ── 账号 CRUD ──

    if (method === 'GET' && path === '/api/accounts') {
      const groupId = url.searchParams.get('groupId') ?? undefined;
      const accounts = storage.getAccounts(workspace.id, groupId);
      // 附带登录状态
      const withStatus = accounts.map(a => {
        const session = storage.getAccountSession(a.id);
        return {
          ...a,
          loginStatus: session
            ? { status: session.loginStatus, username: session.xhsUsername, lastCheckedAt: session.lastCheckedAt }
            : { status: 'unknown' as const },
        };
      });
      json(res, { accounts: withStatus });
      return;
    }

    if (method === 'POST' && path === '/api/accounts') {
      const body = await readBody<{ groupId: string; name: string; persona?: string; tone?: string }>(req);
      if (!body?.groupId || !body?.name) {
        error(res, '缺少 groupId 或 name', 400);
        return;
      }
      const account = storage.createAccount(body.groupId, workspace.id, body.name, body.persona, body.tone);
      allAccounts.push(account);
      accountDrafts.set(account.id, []);
      console.log(`[API] 创建账号: ${account.name} → 业务线 ${body.groupId}`);
      json(res, account);
      return;
    }

    if (method === 'PUT' && /^\/api\/accounts\/[^/]+$/.test(path) && !path.includes('/login')) {
      const accountId = path.split('/api/accounts/')[1];
      const body = await readBody<{ name?: string; persona?: string; tone?: string }>(req);
      const ok = storage.updateAccount(accountId, body);
      json(res, { ok });
      return;
    }

    if (method === 'DELETE' && /^\/api\/accounts\/[^/]+$/.test(path)) {
      const accountId = path.split('/api/accounts/')[1];
      const ok = storage.deleteAccount(accountId);
      if (ok) {
        accountDrafts.delete(accountId);
        const idx = allAccounts.findIndex(a => a.id === accountId);
        if (idx >= 0) allAccounts.splice(idx, 1);
      }
      json(res, { ok });
      return;
    }

    // ── 账号登录管理 ──

    // 一键添加：创建临时账号 + 打开登录页
    if (method === 'POST' && path === '/api/accounts/login-new') {
      const body = await readBody<{ groupId: string }>(req);
      if (!body.groupId) {
        error(res, '缺少 groupId', 400);
        return;
      }
      try {
        // 创建临时账号（名字稍后会被真实用户名替换）
        const tempName = `登录中_${Date.now().toString(36)}`;
        const account = storage.createAccount(body.groupId, workspace.id, tempName);
        console.log(`[API] 创建临时账号: ${account.id} → 业务线 ${body.groupId}`);

        // 打开小红书登录页
        const sm = await getSessionManager();
        await sm.openLoginPage(account.id);

        // macOS: 将 Chrome 窗口带到前台
        try {
          const { exec } = await import('child_process');
          exec('osascript -e \'tell application "Google Chrome" to activate\'');
        } catch { /* ignore non-macOS */ }

        // 记录登录开始时间（用于轮询宽限期）
        loginStartTimes.set(account.id, Date.now());

        json(res, { status: 'login_window_opened', accountId: account.id });
      } catch (err) {
        error(res, `创建登录失败: ${(err as Error).message}`);
      }
      return;
    }

    // 自动轮询：检查登录状态，已登录则自动捕获 Cookie 和用户名
    if (method === 'POST' && /^\/api\/accounts\/[^/]+\/login\/poll$/.test(path)) {
      const accountId = path.match(/\/api\/accounts\/([^/]+)\/login\/poll/)?.[1];
      if (!accountId) {
        error(res, '缺少 accountId', 400);
        return;
      }
      
      // 先检查是否已有异步提取完成的结果
      const savedResult = loginResults.get(accountId);
      if (savedResult) {
        loginResults.delete(accountId);
        json(res, { status: 'logged_in', username: savedResult.username, accountId });
        return;
      }
      
      // 防并发锁：如果已在处理用户名提取，直接返回 processing
      if (loginProcessing.has(accountId)) {
        json(res, { status: 'processing', accountId, message: '正在获取用户信息...' });
        return;
      }
      
      try {
        // 宽限期：登录开始后 10 秒内不检测，防止误读已有 Cookie
        const startTime = loginStartTimes.get(accountId);
        if (startTime && (Date.now() - startTime) < 10000) {
          json(res, { status: 'waiting', accountId, message: '等待登录中...' });
          return;
        }

        const sm = await getSessionManager();
        const status = await sm.checkLoginStatus(accountId);
        console.log(`[API] Poll 检测结果: accountId=${accountId}, loggedIn=${status.loggedIn}, username=${status.username ?? 'N/A'}`);
        if (!status.loggedIn) {
          json(res, { status: 'waiting', accountId });
          return;
        }
        
        // ===== 已登录：锁住并开始提取用户名 =====
        loginProcessing.add(accountId);
        
        // 立即返回 processing，让前端继续轮询（后续轮询会直接返回 processing）
        // 同时在后台开始异步提取
        json(res, { status: 'processing', accountId, message: '登录成功，正在获取用户名...' });
        
        // 后台异步处理用户名提取和 Cookie 捕获
        (async () => {
          let detectedUsername = status.username || '';
          let detectedUserId = '';
          let xhsUserId = '';
          
          try {
            // 先从当前页面尝试（登录后页面可能已自动刷新）
            if (!detectedUsername) {
              const currentInfo = await sm.extractUserInfo(accountId);
              if (currentInfo.username) {
                detectedUsername = currentInfo.username;
                console.log(`[API] 从当前页面获取用户名: ${detectedUsername}`);
              }
              if (currentInfo.userId) detectedUserId = currentInfo.userId;
            }
            
            // 刷新 explore 页面，让 SPA 以已登录身份重新渲染
            // 注意：不要导航到 /user/profile/me — 隔离 Context 会触发 Security Verification
            if (!detectedUsername) {
              console.log(`[API] 刷新 explore 页面...`);
              await sm.navigateAndWait(accountId, 'https://www.xiaohongshu.com/explore');
              await new Promise(r => setTimeout(r, 5000)); // 等 SPA 完全渲染
              
              // 再次提取
              const refreshedInfo = await sm.extractUserInfo(accountId);
              if (refreshedInfo.username) {
                detectedUsername = refreshedInfo.username;
                console.log(`[API] 刷新后获取用户名: ${detectedUsername}`);
              }
              if (refreshedInfo.userId) detectedUserId = detectedUserId || refreshedInfo.userId;
            }
            
            // 最后尝试：从页面 DOM 直接读取侧边栏中的个人主页链接
            if (!detectedUsername) {
              const ctx = sm.getActiveContext(accountId);
              if (ctx) {
                const evalResult = await (sm as any).send('Runtime.evaluate', {
                  expression: `
                    (() => {
                      // 读取用户头像旁边的链接（通常包含 /user/profile/<userId>）
                      const profileLink = document.querySelector('a[href*="/user/profile/"]');
                      const profileHref = profileLink?.getAttribute?.('href') || '';
                      
                      // 页面标题
                      const title = document.title;
                      
                      // 侧边栏或 header 中的用户名文本
                      const possibleNames = [];
                      const nameEls = document.querySelectorAll(
                        '[class*="user"] [class*="name"], [class*="nickname"], ' +
                        '[class*="UserName"], [class*="user-name"], ' +
                        '.reds-account-name, .side-bar-user'
                      );
                      nameEls.forEach(el => {
                        const t = el.textContent?.trim();
                        if (t && t.length > 0 && t.length < 30) possibleNames.push(t);
                      });
                      
                      return JSON.stringify({ profileHref, title, possibleNames });
                    })()
                  `,
                  returnByValue: true,
                }, ctx.sessionId);
                
                const evalVal = (evalResult.result as any)?.value;
                if (typeof evalVal === 'string') {
                  const { profileHref, title, possibleNames } = JSON.parse(evalVal);
                  console.log(`[API] DOM 诊断: profileHref="${profileHref}", title="${title}", names=${JSON.stringify(possibleNames)}`);
                  
                  // 提取 userId 用于后续 API 调用
                  const userIdMatch = profileHref?.match(/\/user\/profile\/([a-f0-9]+)/);
                  if (userIdMatch) {
                    xhsUserId = userIdMatch[1];
                    console.log(`[API] 获取 XHS 用户 ID: ${xhsUserId}`);
                  }
                  
                  // 从 possibleNames 中取第一个
                  if (possibleNames?.length > 0) {
                    detectedUsername = possibleNames[0];
                    console.log(`[API] 从 DOM 获取用户名: ${detectedUsername}`);
                  }
                  
                  // 从页面标题提取
                  if (!detectedUsername && title && title.includes(' - 小红书') && !title.startsWith('小红书')) {
                    const extracted = title.split(' - 小红书')[0].trim();
                    if (extracted && extracted !== '探索' && extracted.length < 30) {
                      detectedUsername = extracted;
                      console.log(`[API] 从标题获取用户名: ${detectedUsername}`);
                    }
                  }
                }
                
                // 保存 xhsUserId（即使没有获取到用户名也要保存）
                if (xhsUserId) {
                  storage.updateAccount(accountId, { xhsUserId });
                }
              }
            }
          } catch (err) {
            console.log(`[API] 用户名提取出错: ${(err as Error).message}`);
          }

          // 捕获 Cookie 和更新账号信息
          try {
            const { cookies, username: cookieUsername } = await sm.captureCookies(accountId);
            let finalName = detectedUsername || cookieUsername || '';
            const finalUserId = detectedUserId || xhsUserId || '';
            
            // 如果还没有昵称但有 userId，用 cookies 在 Node.js 端发 HTTP 请求获取
            if (!finalName && finalUserId) {
              console.log(`[API] 服务端 HTTP 请求获取昵称 (userId=${finalUserId})...`);
              try {
                const parsedCookies = JSON.parse(cookies) as Array<{name: string; value: string; domain?: string}>;
                const cookieStr = parsedCookies
                  .filter(c => c.domain?.includes('xiaohongshu'))
                  .map(c => `${c.name}=${c.value}`)
                  .join('; ');
                
                const profileResp = await fetch(`https://www.xiaohongshu.com/user/profile/${finalUserId}`, {
                  headers: {
                    'Cookie': cookieStr,
                    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36',
                    'Accept': 'text/html,application/xhtml+xml',
                    'Accept-Language': 'zh-CN,zh;q=0.9',
                  },
                  redirect: 'follow',
                  signal: AbortSignal.timeout(10000),
                });
                
                if (profileResp.ok && profileResp.url.includes('/user/profile/')) {
                  const html = await profileResp.text();
                  const titleMatch = html.match(/<title>(.*?)<\/title>/);
                  if (titleMatch) {
                    const title = titleMatch[1];
                    if (title.includes(' - 小红书') && !title.startsWith('小红书')) {
                      finalName = title.split(' - 小红书')[0].trim();
                      console.log(`[API] ✅ 从服务端 HTTP 获取昵称: "${finalName}"`);
                    }
                  }
                } else {
                  console.log(`[API] 服务端请求失败: HTTP ${profileResp.status}, URL=${profileResp.url.substring(0, 80)}`);
                }
              } catch (fetchErr) {
                console.log(`[API] 服务端 HTTP 请求出错: ${(fetchErr as Error).message}`);
              }
            }
            
            finalName = finalName || `XHS_${accountId.slice(0, 6)}`;
            storage.saveAccountSession(accountId, cookies, undefined, finalName);
            storage.updateAccount(accountId, { 
              name: finalName, 
              xhsUsername: finalName,
              ...(finalUserId ? { xhsUserId: finalUserId } : {}),
            });
            await sm.destroyContext(accountId);
            console.log(`[API] 账号登录完成: ${accountId} → ${finalName}`);
            
            // 保存结果到 loginResults，让后续 poll 返回
            loginResults.set(accountId, { username: finalName });
          } catch (err) {
            console.log(`[API] Cookie 捕获失败: ${(err as Error).message}`);
            loginResults.set(accountId, { username: `XHS_${accountId.slice(0, 6)}`, error: (err as Error).message });
          } finally {
            loginStartTimes.delete(accountId);
            loginProcessing.delete(accountId);
          }
        })();
        
      } catch (err) {
        loginProcessing.delete(accountId);
        error(res, `轮询登录状态失败: ${(err as Error).message}`);
      }
      return;
    }
    
    // 查询后台登录处理结果
    if (method === 'GET' && /^\/api\/accounts\/[^/]+\/login\/result$/.test(path)) {
      const accountId = path.match(/\/api\/accounts\/([^/]+)\/login\/result/)?.[1];
      if (!accountId) {
        error(res, '缺少 accountId', 400);
        return;
      }
      
      if (loginProcessing.has(accountId)) {
        json(res, { status: 'processing', accountId });
        return;
      }
      
      const result = loginResults.get(accountId);
      if (result) {
        loginResults.delete(accountId);
        json(res, { status: 'logged_in', username: result.username, accountId });
      } else {
        json(res, { status: 'unknown', accountId });
      }
      return;
    }

    if (method === 'POST' && /^\/api\/accounts\/[^/]+\/login$/.test(path)) {
      const accountId = path.split('/api/accounts/')[1]?.split('/login')[0];
      if (!accountId) {
        error(res, '缺少 accountId', 400);
        return;
      }
      try {
        const sm = await getSessionManager();
        await sm.openLoginPage(accountId);
        json(res, { status: 'login_window_opened', accountId });
      } catch (err) {
        error(res, `打开登录页失败: ${(err as Error).message}`);
      }
      return;
    }

    if (method === 'POST' && /^\/api\/accounts\/[^/]+\/login\/confirm$/.test(path)) {
      const accountId = path.match(/\/api\/accounts\/([^/]+)\/login\/confirm/)?.[1];
      if (!accountId) {
        error(res, '缺少 accountId', 400);
        return;
      }
      try {
        const sm = await getSessionManager();
        const status = await sm.checkLoginStatus(accountId);
        if (!status.loggedIn) {
          json(res, { status: 'not_logged_in', message: '未检测到登录态，请在 Chrome 中完成登录后重试' });
          return;
        }
        const { cookies, username } = await sm.captureCookies(accountId);
        storage.saveAccountSession(accountId, cookies, undefined, username);
        if (username) {
          storage.updateAccount(accountId, { xhsUsername: username });
        }
        await sm.destroyContext(accountId);
        console.log(`[API] 账号登录成功: ${accountId} (${username ?? 'unknown'})`);
        json(res, { status: 'logged_in', username, accountId });
      } catch (err) {
        error(res, `确认登录失败: ${(err as Error).message}`);
      }
      return;
    }

    if (method === 'GET' && /^\/api\/accounts\/[^/]+\/login\/status$/.test(path)) {
      const accountId = path.match(/\/api\/accounts\/([^/]+)\/login\/status/)?.[1];
      if (!accountId) {
        error(res, '缺少 accountId', 400);
        return;
      }
      const session = storage.getAccountSession(accountId);
      if (!session) {
        json(res, { status: 'unknown', accountId });
        return;
      }
      json(res, {
        status: session.loginStatus,
        username: session.xhsUsername,
        lastCheckedAt: session.lastCheckedAt,
        accountId,
      });
      return;
    }

    if (method === 'POST' && /^\/api\/accounts\/[^/]+\/login\/logout$/.test(path)) {
      const accountId = path.match(/\/api\/accounts\/([^/]+)\/login\/logout/)?.[1];
      if (!accountId) {
        error(res, '缺少 accountId', 400);
        return;
      }
      storage.deleteAccountSession(accountId);
      if (sessionManager?.getActiveContext(accountId)) {
        await sessionManager.destroyContext(accountId);
      }
      console.log(`[API] 账号已登出: ${accountId}`);
      json(res, { status: 'logged_out', accountId });
      return;
    }

    if (method === 'POST' && path === '/api/settings') {
      const body = await readBody<{ brand: BrandProfile; product: Product; groupId?: string }>(req);
      const gid = resolveGroupId(body);
      const gs = getGroupSession(gid);
      gs.brand = {
        ...body.brand,
        id: gs.brand?.id ?? generateId(),
        workspaceId: workspace.id,
        createdAt: gs.brand?.createdAt ?? now(),
        updatedAt: now(),
      };
      gs.product = {
        ...body.product,
        id: gs.product?.id ?? generateId(),
        workspaceId: workspace.id,
        createdAt: gs.product?.createdAt ?? now(),
        updatedAt: now(),
      };
      storage.saveBrandProfileForGroup(gs.brand, gid);
      storage.saveProductForGroup(gs.product, gid);
      json(res, { ok: true });
      return;
    }

    if (method === 'GET' && path === '/api/settings') {
      const gid = resolveGroupId({ groupId: url.searchParams.get('groupId') ?? undefined });
      const gs = getGroupSession(gid);
      json(res, { brand: gs.brand, product: gs.product, groupId: gid });
      return;
    }

    if (method === 'POST' && path === '/api/research') {
      const body = await readBody<{
        keywords: string[];
        competitorIds?: string[];
        noteIds?: string[];
        groupId?: string;
      }>(req);

      const gid = resolveGroupId(body);
      const gs = getGroupSession(gid);

      const batchId = generateId();
      const batchTime = now();
      console.log(`[API] 开始研究 [${batchId}] (业务线=${gid}): ${body.keywords.join(', ')}`);

      // ── 注入保存的 Cookie 到主浏览器，让 bb-browser 能以已登录状态搜索 ──
      try {
        const groupAccounts = storage.getAccounts(workspace.id, gid);
        let injected = false;
        for (const acct of groupAccounts) {
          const session = storage.getAccountSession(acct.id);
          if (session?.cookies && session.loginStatus === 'logged_in') {
            const cookies = JSON.parse(session.cookies) as Array<{ name: string; value: string; domain?: string; path?: string; secure?: boolean; httpOnly?: boolean; sameSite?: string; expires?: number }>;
            const xhsCookies = cookies.filter(c => c.domain?.includes('xiaohongshu'));
            if (xhsCookies.length > 0) {
              const { getCDPConfig } = await import('../../../packages/shared/src/utils.js');
              const cdpConfig = getCDPConfig();
              const cdpBase = `http://${cdpConfig.host}:${cdpConfig.port}`;
              
              // 找到 XHS 标签页（或第一个 page 标签页）
              const pagesResp = await fetch(`${cdpBase}/json/list`);
              const pages = await pagesResp.json() as Array<{ id: string; type: string; webSocketDebuggerUrl: string; url: string }>;
              const xhsTab = pages.find(p => p.type === 'page' && p.url.includes('xiaohongshu.com'))
                          || pages.find(p => p.type === 'page');
              
              if (xhsTab?.webSocketDebuggerUrl) {
                // 用 WebSocket 连接到 XHS 标签页注入 cookies
                const ws = new WebSocket(xhsTab.webSocketDebuggerUrl);
                let msgId = 0;
                
                await new Promise<void>((resolve, reject) => {
                  const timeout = setTimeout(() => { ws.close(); reject(new Error('CDP WS timeout')); }, 5000);
                  ws.onopen = async () => {
                    try {
                      // 启用 Network
                      ws.send(JSON.stringify({ id: ++msgId, method: 'Network.enable' }));
                      
                      // 注入每个 cookie
                      for (const c of xhsCookies) {
                        ws.send(JSON.stringify({
                          id: ++msgId,
                          method: 'Network.setCookie',
                          params: {
                            name: c.name,
                            value: c.value,
                            domain: c.domain || '.xiaohongshu.com',
                            path: c.path || '/',
                            secure: c.secure ?? true,
                            httpOnly: c.httpOnly ?? false,
                            ...(c.sameSite ? { sameSite: c.sameSite } : {}),
                            ...(c.expires ? { expires: c.expires } : {}),
                          },
                        }));
                      }
                      
                      // 如果 XHS tab 已经打开，刷新它让 cookie 生效
                      if (xhsTab.url.includes('xiaohongshu.com')) {
                        ws.send(JSON.stringify({
                          id: ++msgId,
                          method: 'Page.reload',
                          params: { ignoreCache: false },
                        }));
                      } else {
                        // 导航到 XHS
                        ws.send(JSON.stringify({
                          id: ++msgId,
                          method: 'Page.navigate',
                          params: { url: 'https://www.xiaohongshu.com/explore' },
                        }));
                      }
                      
                      // 等一小段时间确保命令都发出去了
                      setTimeout(() => {
                        clearTimeout(timeout);
                        ws.close();
                        resolve();
                      }, 1000);
                    } catch (e) {
                      clearTimeout(timeout);
                      ws.close();
                      reject(e);
                    }
                  };
                  ws.onerror = () => { clearTimeout(timeout); reject(new Error('CDP WS error')); };
                });
                
                // 等页面刷新完成
                await new Promise(r => setTimeout(r, 3000));
                
                console.log(`[API] ✅ 已注入 ${xhsCookies.length} 个 Cookie 到 XHS 标签页 (账号: ${acct.name})`);
                injected = true;
              }
            }
            if (injected) break;
          }
        }
        if (!injected) {
          console.log('[API] ⚠️ 未找到可用的登录 Cookie，搜索可能因未登录而失败');
        }
      } catch (err) {
        console.error(`[API] Cookie 注入失败 (非致命): ${(err as Error).message}`);
      }

      const allSources: ResearchSource[] = [];
      const searchErrors: string[] = [];

      for (const keyword of body.keywords) {
        console.log(`[API] 搜索: ${keyword}`);
        try {
          const results = await adapter.searchContent(keyword);
          allSources.push(...results);
          console.log(`[API]   → ${results.length} 条结果`);
        } catch (err) {
          const msg = (err as Error).message;
          console.error(`[API]   搜索失败: ${msg}`);
          searchErrors.push(`${keyword}: ${msg}`);
        }
      }

      // 所有关键词都失败了 → 返回错误而非空 batch
      if (allSources.length === 0 && searchErrors.length > 0) {
        const isNotConnected = searchErrors.some(e => e.includes('not connected') || e.includes('ECONNREFUSED') || e.includes('daemon'));
        const userMsg = isNotConnected
          ? '搜索失败：Chrome 远程调试未连接。请确保 Chrome 以 --remote-debugging-port=9222 启动，并且 bb-browser daemon 已连接。'
          : `搜索失败：${searchErrors.join('; ')}`;
        error(res, userMsg, 502);
        return;
      }

      const topNotes = allSources
        .filter(s => s.rawData?.['noteId'])
        .sort((a, b) => (b.metrics?.likes ?? 0) - (a.metrics?.likes ?? 0))
        .slice(0, 3);

      for (const note of topNotes) {
        const noteId = note.rawData?.['noteId'] as string;
        console.log(`[API] 读取笔记: ${noteId}`);
        try {
          const detail = await adapter.readPost(noteId);
          if (detail) allSources.push(detail);
        } catch (err) {
          console.error(`[API]   读取失败: ${(err as Error).message}`);
        }
      }

      // 追加到 session（不覆盖历史）
      gs.sources = [...gs.sources, ...allSources];
      for (const s of allSources) {
        try { storage.saveResearchSource({ ...s, groupId: gid } as ResearchSource & { groupId: string }); } catch { /* ignore dup */ }
      }

      console.log(`[API] 研究完成: ${allSources.length} 条材料 (业务线=${gid})${searchErrors.length > 0 ? ` (${searchErrors.length} 个关键词失败)` : ''}`);
      json(res, {
        batchId,
        keywords: body.keywords,
        timestamp: batchTime,
        sources: allSources,
        groupId: gid,
        ...(searchErrors.length > 0 ? { warnings: searchErrors } : {}),
      });
      return;
    }

    if (method === 'GET' && path === '/api/sources') {
      const gid = resolveGroupId({ groupId: url.searchParams.get('groupId') ?? undefined });
      const gs = getGroupSession(gid);
      json(res, { sources: gs.sources, groupId: gid });
      return;
    }

    if (method === 'POST' && path === '/api/topics') {
      const body = await readBody<{ sourceIds?: string[]; groupId?: string }>(req);
      const gid = resolveGroupId(body);
      const gs = getGroupSession(gid);
      
      // 如果前端传了 sourceIds，只用这些素材；否则用该组全部
      const filteredSources = body?.sourceIds && body.sourceIds.length > 0
        ? gs.sources.filter(s => body.sourceIds!.includes(s.id))
        : gs.sources;

      if (filteredSources.length === 0) {
        error(res, '请先执行研究，采集数据后再生成选题', 400);
        return;
      }
      if (!gs.brand?.name || !gs.product?.name) {
        error(res, '请先到设置页配置品牌和产品信息', 400);
        return;
      }

      console.log(`[API] 生成选题 (业务线=${gid})... (筛选后 ${filteredSources.length}/${gs.sources.length} 条素材)`);
      const topicPool = await engine.generateTopics({
        platform: 'xiaohongshu',
        goal: '生成小红书种草笔记',
        brand: gs.brand,
        product: gs.product,
        research: filteredSources,
        outputFormat: 'note',
      });

      gs.topics = topicPool.topics;
      storage.saveTopics(workspace.id, topicPool.topics, gid);
      console.log(`[API] 生成了 ${topicPool.topics.length} 个选题 (业务线=${gid})`);
      json(res, { topics: topicPool.topics, groupId: gid });
      return;
    }

    if (method === 'GET' && path === '/api/topics') {
      const gid = resolveGroupId({ groupId: url.searchParams.get('groupId') ?? undefined });
      const gs = getGroupSession(gid);
      json(res, { topics: gs.topics, groupId: gid });
      return;
    }

    if (method === 'POST' && path === '/api/drafts') {
      const body = await readBody<{ topicId: string; accountId?: string; groupId?: string }>(req);
      const gid = resolveGroupId(body);
      const aid = resolveAccountId(body);
      const gs = getGroupSession(gid);
      const topic = gs.topics.find(t => t.id === body.topicId);
      if (!topic) {
        error(res, '选题不存在', 404);
        return;
      }
      if (!gs.brand || !gs.product) {
        error(res, '请先配置品牌信息', 400);
        return;
      }

      // 查找账号的人设信息，用于个性化草稿
      const account = storage.getAccount(aid);
      const personaOverride = account?.persona ? `\n\n【账号人设】${account.persona}` : '';
      const toneOverride = account?.tone || '';

      console.log(`[API] 生成草稿: ${topic.title} (账号=${account?.name ?? aid})`);
      
      // 如果账号有自己的 tone/persona，临时覆盖品牌设置中的
      const brandForDraft = toneOverride || personaOverride ? {
        ...gs.brand,
        tone: toneOverride || gs.brand.tone,
        persona: (gs.brand.persona || '') + personaOverride,
      } : gs.brand;

      const draft = await engine.generateDraft(
        topic,
        brandForDraft,
        gs.product,
        gs.sources,
        workspace.id,
      );

      const qa = policy.check(draft, gs.brand);
      draft.qaResult = qa;
      console.log(`[API] QA 风险: ${qa.overallRisk}`);

      try { storage.saveDraft({ ...draft, accountId: aid } as Draft & { accountId: string }); } catch { /* ignore */ }
      accountDrafts.set(aid, storage.getDrafts(workspace.id, aid));

      json(res, { ...draft, accountId: aid });
      return;
    }

    // ── 审核中心 ──
    if (method === 'GET' && path === '/api/review/drafts') {
      const dateFilter = (url.searchParams.get('date') ?? 'all') as 'today' | 'week' | 'all';
      const groupIdFilter = url.searchParams.get('groupId') ?? undefined;
      const riskFilter = url.searchParams.get('risk') ?? undefined;

      const drafts = storage.getReviewDrafts(workspace.id, {
        date: dateFilter,
        groupId: groupIdFilter,
        risk: riskFilter,
      });

      json(res, { drafts, total: drafts.length });
      return;
    }

    if (method === 'GET' && path === '/api/drafts') {
      const aid = url.searchParams.get('accountId') ?? undefined;
      if (aid) {
        json(res, { drafts: accountDrafts.get(aid) ?? storage.getDrafts(workspace.id, aid), accountId: aid });
      } else {
        // 无 accountId: 返回所有草稿
        const allDrafts = storage.getDrafts(workspace.id);
        json(res, { drafts: allDrafts });
      }
      return;
    }

    if (method === 'DELETE' && path.startsWith('/api/drafts/')) {
      const draftId = path.split('/api/drafts/')[1];
      if (!draftId) {
        error(res, '缺少 draftId', 400);
        return;
      }
      const deleted = storage.deleteDraft(draftId);
      if (deleted) {
        // 刷新所有 accountDrafts
        for (const [aid] of accountDrafts) {
          accountDrafts.set(aid, storage.getDrafts(workspace.id, aid));
        }
        console.log(`[API] 已删除草稿: ${draftId}`);
      }
      json(res, { ok: deleted });
      return;
    }

    if (method === 'PUT' && /^\/api\/drafts\/[^/]+\/status$/.test(path)) {
      const draftId = path.split('/api/drafts/')[1]?.split('/status')[0];
      const body = await readBody<{ status: string }>(req);
      if (!draftId || !body?.status) {
        error(res, '缺少参数', 400);
        return;
      }
      const ok = storage.updateDraftStatus(draftId, body.status);
      if (ok) {
        // 刷新所有 accountDrafts
        for (const [aid] of accountDrafts) {
          accountDrafts.set(aid, storage.getDrafts(workspace.id, aid));
        }
        console.log(`[API] 草稿状态更新: ${draftId} → ${body.status}`);
      }
      json(res, { ok });
      return;
    }

    if (method === 'PUT' && /^\/api\/sources\/[^/]+\/bookmark$/.test(path)) {
      const sourceId = path.split('/api/sources/')[1]?.split('/bookmark')[0];
      const body = await readBody<{ bookmarked: boolean }>(req);
      if (!sourceId || body?.bookmarked === undefined) {
        error(res, '缺少参数', 400);
        return;
      }
      storage.toggleSourceBookmark(sourceId, body.bookmarked);
      // 更新所有 group session 中对应 source
      for (const [, gs] of groupSessions) {
        const src = gs.sources.find(s => s.id === sourceId);
        if (src) (src as Record<string, unknown>)['bookmarked'] = body.bookmarked;
      }
      console.log(`[API] 素材${body.bookmarked ? '收藏' : '取消收藏'}: ${sourceId}`);
      json(res, { ok: true });
      return;
    }

    if (method === 'POST' && path === '/api/publish/prepare') {
      const body = await readBody<PreparePublishRequest>(req);
      if (!body?.draftId) {
        error(res, '缺少 draftId', 400);
        return;
      }

      const artifact = await publishPrepareService.prepare(body);
      json(res, {
        status: 'needs_user_confirm',
        artifact,
        images: artifact.images,
      });
      return;
    }

    if (method === 'POST' && path === '/api/publish/retry-image') {
      const body = await readBody<RetryImageRequest>(req);
      if (!body?.draftId || !body?.imageIndex) {
        error(res, '缺少 draftId 或 imageIndex', 400);
        return;
      }

      const artifact = await publishPrepareService.retryImage(body);
      json(res, {
        status: 'needs_user_confirm',
        artifact,
        images: artifact.images,
      });
      return;
    }

    if (method === 'GET' && path === '/api/publish/status') {
      const draftId = url.searchParams.get('draftId');
      if (!draftId) {
        error(res, '缺少 draftId', 400);
        return;
      }

      const status = publishPrepareService.getStatus(draftId);
      json(res, status);
      return;
    }

    error(res, 'Not Found', 404);
  } catch (err) {
    console.error('[API] Error:', err);
    error(res, (err as Error).message);
  }
});

const PORT = parseInt(process.env.API_PORT ?? '3001', 10);

server.listen(PORT, '127.0.0.1', () => {
  console.log(`
╔════════════════════════════════════════════╗
║  🚀 Rednote API Server                    ║
║  http://127.0.0.1:${PORT}                    ║
║                                            ║
║  Endpoints:                                ║
║  POST /api/research            → 搜索小红书 ║
║  POST /api/topics              → 生成选题   ║
║  POST /api/drafts              → 生成草稿   ║
║  POST /api/publish/prepare     → 发布准备   ║
║  POST /api/publish/retry-image → 重试配图   ║
║  GET  /api/publish/status      → 准备状态   ║
║  POST /api/settings            → 保存设置   ║
║  GET  /api/status              → 连接状态   ║
╚════════════════════════════════════════════╝
  `);
});
