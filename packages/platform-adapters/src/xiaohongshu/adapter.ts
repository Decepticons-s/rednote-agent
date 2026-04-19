// ============================================================
// 小红书平台适配器
// 通过 bb-browser site 命令获取结构化数据
// 复用用户日常浏览器的登录态
// ============================================================

import { BBBrowserClient, BrowserRuntime } from '@rednote/browser-runtime';
import { RednoteError } from '@rednote/shared';
import type {
  PlatformAdapter, PlatformAccount, ResearchSource,
  Draft, Asset, EngagementSnapshot,
} from '@rednote/shared';
import { generateId, now } from '@rednote/shared';

interface BBSearchItem {
  id: string;
  note_id: string;
  xsec_token: string;
  title: string;
  type: string;
  url: string;
  author: string;
  author_id: string;
  likes: string;
  cover: string | null;
  time: string | null;
}

interface BBNoteDetail {
  id: string;
  note_id: string;
  title: string;
  desc: string;
  type: string;
  author: string;
  author_id: string;
  likes: string;
  comments: string;
  collects: string;
  shares: string;
  tags: string[];
  images: string[];
  time: string | null;
}

interface BBCommentItem {
  author: string;
  author_id?: string;
  content: string;
  likes: string;
  time: string | null;
  sub_comments?: Array<{
    author: string;
    content: string;
  }>;
}

interface BBUserPost {
  id: string;
  note_id: string;
  title: string;
  type: string;
  likes: string;
  cover: string | null;
}

export class XiaohongshuAdapter implements PlatformAdapter {
  platform = 'xiaohongshu' as const;
  private workspaceId: string;
  private bb: BBBrowserClient;

  constructor(workspaceId: string, bb?: BBBrowserClient) {
    this.workspaceId = workspaceId;
    this.bb = bb ?? new BBBrowserClient();
  }

  async readProfile(): Promise<PlatformAccount | null> {
    try {
      const data = await this.bb.site<{
        user_id?: string;
        nickname?: string;
      }>('xiaohongshu/me');

      if (!data?.nickname) return null;

      return {
        id: generateId(),
        workspaceId: this.workspaceId,
        platform: 'xiaohongshu',
        username: data.user_id ?? '',
        displayName: data.nickname,
        isLoggedIn: true,
        lastCheckedAt: now(),
      };
    } catch {
      try {
        const results = await this.searchContent('测试', 1);
        return {
          id: generateId(),
          workspaceId: this.workspaceId,
          platform: 'xiaohongshu',
          username: 'unknown',
          displayName: results.length > 0 ? '已登录（通过搜索验证）' : '未登录',
          isLoggedIn: results.length > 0,
          lastCheckedAt: now(),
        };
      } catch {
        return null;
      }
    }
  }

  async searchContent(keyword: string, limit: number = 20, sort: string = 'general'): Promise<ResearchSource[]> {
    const raw = await this.bb.site<{
      keyword?: string;
      notes?: BBSearchItem[];
      items?: BBSearchItem[];
    } | BBSearchItem[]>('xiaohongshu/search', keyword, sort);

    let items: BBSearchItem[] = [];
    if (Array.isArray(raw)) {
      items = raw;
    } else if (raw && typeof raw === 'object') {
      items = (raw as any).notes ?? (raw as any).items ?? (raw as any).data?.items ?? [];
    }

    return items.slice(0, limit).map((item) => ({
      id: generateId(),
      workspaceId: this.workspaceId,
      type: 'platform_search' as const,
      platform: 'xiaohongshu' as const,
      url: item.url,
      title: item.title,
      author: item.author,
      metrics: {
        likes: this.parseCount(item.likes),
      },
      rawData: {
        noteId: item.note_id,
        authorId: item.author_id,
        type: item.type,
        cover: item.cover,
        xsecToken: item.xsec_token,
      },
      collectedAt: now(),
    }));
  }

  async readPost(noteId: string): Promise<ResearchSource | null> {
    try {
      const raw = await this.bb.site<BBNoteDetail | { data: BBNoteDetail }>('xiaohongshu/note', noteId);
      const data = (raw && typeof raw === 'object' && 'data' in raw) ? (raw as any).data : raw;
      if (!data) return null;

      return {
        id: generateId(),
        workspaceId: this.workspaceId,
        type: 'competitor_post',
        platform: 'xiaohongshu',
        url: `https://www.xiaohongshu.com/explore/${noteId}`,
        title: data.title,
        content: data.desc,
        author: data.author,
        metrics: {
          likes: this.parseCount(data.likes),
          comments: this.parseCount(data.comments),
          bookmarks: this.parseCount(data.collects),
          shares: this.parseCount(data.shares),
        },
        rawData: {
          noteId: data.note_id ?? noteId,
          authorId: data.author_id,
          tags: data.tags ?? [],
          images: data.images ?? [],
          type: data.type,
          time: data.time,
        },
        collectedAt: now(),
      };
    } catch {
      return null;
    }
  }

  async readComments(noteId: string, limit: number = 30): Promise<ResearchSource[]> {
    try {
      const raw = await this.bb.site<BBCommentItem[] | { data: { items: BBCommentItem[] } }>(
        'xiaohongshu/comments', noteId, String(limit),
      );

      let comments: BBCommentItem[] = [];
      if (Array.isArray(raw)) {
        comments = raw;
      } else if (raw && typeof raw === 'object') {
        comments = (raw as any).data?.items ?? (raw as any).items ?? [];
      }

      if (comments.length === 0) return [];

      return [{
        id: generateId(),
        workspaceId: this.workspaceId,
        type: 'comments',
        platform: 'xiaohongshu',
        url: `https://www.xiaohongshu.com/explore/${noteId}`,
        title: `笔记 ${noteId.slice(0, 8)}... 的评论 (${comments.length}条)`,
        content: comments
          .map(c => `${c.author}: ${c.content}`)
          .join('\n'),
        metrics: { comments: comments.length },
        rawData: { noteId, comments },
        collectedAt: now(),
      }];
    } catch {
      return [];
    }
  }

  async readUserPosts(userId: string, limit: number = 20): Promise<ResearchSource[]> {
    try {
      const raw = await this.bb.site<BBUserPost[] | { data: { items: BBUserPost[] } }>(
        'xiaohongshu/user_posts', userId, String(limit),
      );

      let posts: BBUserPost[] = [];
      if (Array.isArray(raw)) {
        posts = raw;
      } else if (raw && typeof raw === 'object') {
        posts = (raw as any).data?.items ?? (raw as any).items ?? [];
      }

      return posts.slice(0, limit).map((item) => ({
        id: generateId(),
        workspaceId: this.workspaceId,
        type: 'profile' as const,
        platform: 'xiaohongshu' as const,
        url: `https://www.xiaohongshu.com/explore/${item.note_id}`,
        title: item.title,
        author: userId,
        metrics: {
          likes: this.parseCount(item.likes),
        },
        rawData: {
          noteId: item.note_id,
          userId,
          type: item.type,
          cover: item.cover,
        },
        collectedAt: now(),
      }));
    } catch {
      return [];
    }
  }

  private parseCount(val: string | number | undefined | null): number {
    if (val === null || val === undefined) return 0;
    if (typeof val === 'number') return val;
    const str = String(val).trim();
    if (str.includes('万') || str.toLowerCase().includes('w')) {
      const num = parseFloat(str.replace(/[万w]/gi, ''));
      return isNaN(num) ? 0 : Math.round(num * 10000);
    }
    return parseInt(str.replace(/[^\d]/g, '')) || 0;
  }

  async openPublisher(): Promise<boolean> {
    const browser = new BrowserRuntime();
    await browser.connect();

    try {
      await browser.navigate('https://creator.xiaohongshu.com/publish/publish', 15000);
      const input = await browser.findFirstSelector([
        'textarea[placeholder*="正文"]',
        '[contenteditable="true"]',
      ]);
      return Boolean(input);
    } finally {
      browser.disconnect();
    }
  }

  async fillPublisher(draft: Draft): Promise<boolean> {
    const browser = new BrowserRuntime();
    await browser.connect();

    try {
      await browser.navigate('https://creator.xiaohongshu.com/publish/publish', 15000);

      const titleSelector = await browser.findFirstSelector([
        'input[placeholder*="标题"]',
        'textarea[placeholder*="标题"]',
      ]);
      if (titleSelector) {
        await browser.typeIntoElement(titleSelector, (draft.titles[0] ?? '').slice(0, 20));
      }

      const bodySelector = await browser.findFirstSelector([
        'textarea[placeholder*="正文"]',
        '[contenteditable="true"]',
        'div[role="textbox"]',
      ]);
      if (bodySelector) {
        const hashtags = draft.hashtags.map(tag => `#${tag}`).join(' ');
        const fullText = [draft.body, hashtags].filter(Boolean).join('\n\n');
        await browser.typeIntoElement(bodySelector, fullText);
      }

      return true;
    } catch (error) {
      throw new RednoteError(
        'PUBLISH_PREP_FAILED',
        `填充发布内容失败: ${(error as Error).message}`,
        true,
      );
    } finally {
      browser.disconnect();
    }
  }

  async uploadAssets(assets: Asset[]): Promise<boolean> {
    const images = assets.filter(asset => asset.type === 'image').map(asset => asset.filePath);
    if (images.length === 0) return true;

    const browser = new BrowserRuntime();
    await browser.connect();

    try {
      await browser.navigate('https://creator.xiaohongshu.com/publish/publish', 15000);
      const uploadSelector = await browser.findFirstSelector([
        'input[type="file"]',
        'input[accept*="image"]',
      ]);
      if (!uploadSelector) {
        throw new RednoteError('BROWSER_SELECTOR_NOT_FOUND', '未找到图片上传控件', true);
      }

      await browser.uploadFile(uploadSelector, images);
      return true;
    } catch (error) {
      throw new RednoteError(
        'BROWSER_UPLOAD_FAILED',
        `上传素材失败: ${(error as Error).message}`,
        true,
      );
    } finally {
      browser.disconnect();
    }
  }

  async collectMetrics(_postId: string): Promise<EngagementSnapshot | null> {
    throw new Error('Phase 1 — 尚未实现');
  }
}
