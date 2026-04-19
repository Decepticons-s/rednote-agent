import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { RednoteError } from '../../../../packages/shared/src/errors.js';
import type {
  Draft,
  PublishImageItem,
  PublishPrepStatus,
  PublishReadyArtifact,
} from '../../../../packages/shared/src/types.js';
import { StorageService } from '../../../../packages/storage/src/storage.js';
import { LLMClient } from '../../../../packages/content-engine/src/llm-client.js';
import { buildDraftOutputDir } from './artifact-paths.js';
import {
  ensureOutputDirs,
  loadManifest,
  writeManifest,
  writePublishReadyJson,
  writePublishReadyTxt,
} from './artifact-store.js';
import { normalizeBodyForPublish } from './text-normalizer.js';
import { rewriteImagePrompts } from './prompt-rewriter.js';
import { FlowRunner } from './flow-runner.js';
import type {
  PreparePublishRequest,
  PublishStatusResponse,
  RetryImageRequest,
} from './publish-types.js';

interface PublishRuntimeState {
  status: PublishPrepStatus;
  artifact?: PublishReadyArtifact;
  lastError?: string;
}

interface PrepareServiceOptions {
  dataDir?: string;
  flowProjectUrl: string;
}

export class PublishPrepareService {
  private stateByDraftId = new Map<string, PublishRuntimeState>();
  private storage: StorageService;
  private llm: LLMClient;
  private flowRunner: FlowRunner;
  private dataDir: string;

  constructor(options: PrepareServiceOptions) {
    this.dataDir = options.dataDir ?? resolve(process.cwd(), 'data');
    this.storage = new StorageService(this.dataDir);
    this.llm = new LLMClient();
    this.flowRunner = new FlowRunner({ flowProjectUrl: options.flowProjectUrl });
  }

  async prepare(request: PreparePublishRequest): Promise<PublishReadyArtifact> {
    try {
      const draft = this.getDraftOrThrow(request.draftId);

      this.setStatus(draft.id, { status: 'preparing_text' });

      const normalized = await normalizeBodyForPublish(
        draft.body,
        async (rewritePrompt) => {
          const response = await this.llm.chat([
            {
              role: 'system',
              content: '你是小红书内容编辑器。输出纯文本，控制在1000字以内，不要Markdown格式。',
            },
            {
              role: 'user',
              content: rewritePrompt,
            },
          ], { temperature: 0.4, maxTokens: 1800 });
          return response.content;
        },
      );

      this.setStatus(draft.id, { status: 'rewriting_prompts' });

      const images = await rewriteImagePrompts(
        draft.imagesSuggestions ?? [],
        async (suggestion, index) => {
          const response = await this.llm.chat([
            {
              role: 'system',
              content: `你是一个小红书配图 Prompt 专家。将配图建议改写为适合 AI 文生图的 Prompt。

要求：
1. 9:16 竖图构图
2. 画面中出现的所有文字必须是中文（专有名词如 ChatGPT、Codex 除外）
3. 风格必须贴合小红书审美：真实感、生活化、自然光线、柔和色调
4. 禁止：UI 截图风格、3D 渲染感、过度饱和色彩、明显 AI 绘画痕迹
5. 追求：像真人拍摄的手机照片，有质感的实物摆拍、手写笔记、咖啡桌场景等
6. 只输出 Prompt 正文，不要任何解释`,
            },
            {
              role: 'user',
              content: `第${index + 1}张建议：${suggestion}`,
            },
          ], { temperature: 0.6, maxTokens: 800 });
          return response.content;
        },
      );

      const nowIso = new Date().toISOString();
      const topicTitle = draft.titles[0] ?? '未命名选题';
      const outputDir = buildDraftOutputDir(this.dataDir, topicTitle, nowIso);
      ensureOutputDirs(outputDir);

      const artifact: PublishReadyArtifact = {
        draftId: draft.id,
        topicTitle,
        title: topicTitle,
        body: normalized.body,
        bodyCharCount: normalized.bodyCharCount,
        hashtags: draft.hashtags,
        images,
        outputDir,
        readyAt: nowIso,
      };

      writePublishReadyTxt(outputDir, artifact.body);
      writePublishReadyJson(outputDir, artifact);
      writeManifest(outputDir, artifact.images);

      this.setStatus(draft.id, { status: 'generating_images', artifact });

      const generated = await this.flowRunner.generateImages({
        draftId: draft.id,
        outputDir,
        images: artifact.images,
        onImageUpdated: (updatedImages) => {
          artifact.images = updatedImages;
          writeManifest(outputDir, updatedImages);
          writePublishReadyJson(outputDir, artifact);
        },
      });

      artifact.images = generated;
      this.setStatus(draft.id, { status: 'downloading_images', artifact });

      this.syncAssetsToStorage(draft, artifact.images);

      let autofillOk = false;
      try {
        autofillOk = await this.flowRunner.autofillPublishPage({
          title: artifact.title,
          body: artifact.body,
          hashtags: artifact.hashtags,
          imagePaths: artifact.images
            .filter(i => i.status === 'success' && i.filePath)
            .map(i => i.filePath as string),
        });
      } catch (err) {
        console.warn(`[PublishPrepare] 自动填充失败（非致命）: ${(err as Error).message}`);
        console.warn('[PublishPrepare] 素材已保存到磁盘，用户可手动填充');
      }

      this.setStatus(draft.id, {
        status: 'needs_user_confirm',
        artifact,
      });

      return artifact;
    } catch (error) {
      const message = (error as Error).message;
      this.setStatus(request.draftId, {
        status: 'failed',
        lastError: message,
      });
      throw error;
    }
  }

  async retryImage(request: RetryImageRequest): Promise<PublishReadyArtifact> {
    const draft = this.getDraftOrThrow(request.draftId);
    const runtime = this.stateByDraftId.get(draft.id);
    const artifact = runtime?.artifact ?? this.loadArtifactFromDisk(draft.id, draft.titles[0] ?? '未命名选题');

    const manifest = loadManifest(artifact.outputDir);
    const existing = manifest.length > 0 ? manifest : artifact.images;

    const target = existing.find((img) => img.index === request.imageIndex);
    if (!target) {
      throw new RednoteError('PUBLISH_PREP_FAILED', `未找到图片索引 ${request.imageIndex}`);
    }

    target.status = 'pending';
    target.attempts = 0;
    target.errorMessage = undefined;

    this.setStatus(draft.id, { status: 'generating_images', artifact: { ...artifact, images: existing } });

    const regenerated = await this.flowRunner.generateImages({
      draftId: draft.id,
      outputDir: artifact.outputDir,
      images: existing,
      onlyIndexes: [request.imageIndex],
      onImageUpdated: (updatedImages) => {
        writeManifest(artifact.outputDir, updatedImages);
      },
    });

    artifact.images = regenerated;
    writePublishReadyJson(artifact.outputDir, artifact);

    this.syncAssetsToStorage(draft, artifact.images);

    this.setStatus(draft.id, {
      status: 'needs_user_confirm',
      artifact,
    });

    return artifact;
  }

  getStatus(draftId: string): PublishStatusResponse {
    const state = this.stateByDraftId.get(draftId);
    if (!state) return { status: 'idle' };
    return {
      status: state.status,
      artifact: state.artifact,
      lastError: state.lastError,
      message: state.status === 'needs_user_confirm'
        ? '素材与发布页已准备好，请手动检查并点击发布按钮'
        : undefined,
    };
  }

  private getDraftOrThrow(draftId: string): Draft {
    const workspace = this.storage.getDefaultWorkspace();
    const drafts = this.storage.getDrafts(workspace.id);
    const draft = drafts.find((d) => d.id === draftId);

    if (!draft) {
      throw new RednoteError('STORAGE_NOT_FOUND', `草稿不存在: ${draftId}`);
    }

    return draft;
  }

  private loadArtifactFromDisk(draftId: string, topicTitle: string): PublishReadyArtifact {
    const datePart = new Date().toISOString().slice(0, 10);
    const outputDir = buildDraftOutputDir(this.dataDir, topicTitle, `${datePart}T00:00:00.000Z`);
    const filePath = resolve(outputDir, 'publish-ready.json');

    try {
      return JSON.parse(readFileSync(filePath, 'utf-8')) as PublishReadyArtifact;
    } catch {
      throw new RednoteError('STORAGE_NOT_FOUND', `未找到发布产物: ${draftId}`);
    }
  }

  private syncAssetsToStorage(draft: Draft, images: PublishImageItem[]): void {
    for (const image of images) {
      if (image.status !== 'success' || !image.filePath) continue;
      this.storage.saveAsset({
        id: `${draft.id}-${image.index}`,
        workspaceId: draft.workspaceId,
        draftId: draft.id,
        type: 'image',
        filePath: image.filePath,
        description: image.originalSuggestion,
        createdAt: new Date().toISOString(),
      });
    }
  }

  private setStatus(draftId: string, next: PublishRuntimeState): void {
    this.stateByDraftId.set(draftId, next);
  }
}
