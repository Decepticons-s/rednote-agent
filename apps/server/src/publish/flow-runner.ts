import { existsSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { RednoteError } from '../../../../packages/shared/src/errors.js';
import { sleep } from '../../../../packages/shared/src/utils.js';
import type { PublishImageItem } from '../../../../packages/shared/src/types.js';
import { BrowserRuntime } from '../../../../packages/browser-runtime/src/browser.js';
import { buildImageFilePath, ensureImagesDir, inferFileExtension, moveDownloadedImage } from './artifact-paths.js';

interface GenerateImagesParams {
  draftId: string;
  outputDir: string;
  images: PublishImageItem[];
  onlyIndexes?: number[];
  onImageUpdated?: (images: PublishImageItem[]) => void;
}

interface AutofillParams {
  title: string;
  body: string;
  hashtags: string[];
  imagePaths: string[];
}

interface FlowRunnerOptions {
  flowProjectUrl: string;
}

interface FlowBoardState {
  imageSources: string[];
  failureCount: number;
}

const MAX_ATTEMPTS = 3;

export class FlowRunner {
  private flowProjectUrl: string;

  constructor(options: FlowRunnerOptions) {
    this.flowProjectUrl = options.flowProjectUrl;
  }

  async generateImages(params: GenerateImagesParams): Promise<PublishImageItem[]> {
    ensureImagesDir(params.outputDir);
    const images = params.images.map((img) => ({ ...img }));

    const browser = new BrowserRuntime();
    await browser.connect();

    try {
      await browser.navigate(this.flowProjectUrl, 20000);

      for (const image of images) {
        if (params.onlyIndexes && !params.onlyIndexes.includes(image.index)) continue;
        if (!params.onlyIndexes && image.status === 'success' && image.filePath) continue;

        const result = await this.generateSingleImage(browser, params.outputDir, image);
        image.attempts = result.attempts;
        image.status = result.status;
        image.errorMessage = result.errorMessage;
        image.filePath = result.filePath;

        params.onImageUpdated?.(images.map((item) => ({ ...item })));
      }
    } finally {
      browser.disconnect();
    }

    return images;
  }

  async autofillPublishPage(params: AutofillParams): Promise<boolean> {
    const browser = new BrowserRuntime();
    await browser.connect();

    try {
      await browser.navigate('https://creator.xiaohongshu.com/publish/publish', 20000);
      await sleep(3000); // wait for SPA to settle

      // ── Step 1: 切换到「上传图文」tab（默认是「上传视频」）──
      const tabSwitched = await this.switchToImageTextTab(browser);
      if (!tabSwitched) {
        console.warn('[FlowRunner] 未能确认切换到图文 tab，继续尝试...');
      }
      await sleep(2000);

      // ── Step 2: 上传图片（上传完成后 XHS 会自动跳转到编辑页）──
      if (params.imagePaths.length > 0) {
        const uploadSuccess = await this.uploadImagesToXHS(browser, params.imagePaths);
        if (!uploadSuccess) {
          console.warn('[FlowRunner] 图片上传失败，跳过文字填充');
          return false;
        }
      }

      // ── Step 3: 等待页面跳转到编辑页（标题输入框出现为标志）──
      console.log('[FlowRunner] 等待 XHS 编辑页加载...');
      const editPageReady = await this.waitForEditPage(browser, 30000);
      if (!editPageReady) {
        console.warn('[FlowRunner] 编辑页未加载，尝试继续填充...');
      }

      // ── Step 4: 填写标题 ──
      const titleSelector = await browser.getFirstExistingSelector([
        'input[placeholder*="标题"]',
        'textarea[placeholder*="标题"]',
        '#title',
        'input[maxlength="20"]',
        '.title-input input',
        '.c-input_inner',
      ]);

      if (titleSelector) {
        await browser.typeIntoElement(titleSelector, params.title.slice(0, 20));
        console.log('[FlowRunner] 标题已填入');
      } else {
        console.warn('[FlowRunner] 未找到标题输入框');
      }

      // ── Step 5: 填写正文 + 话题标签 ──
      const bodySelector = await browser.getFirstExistingSelector([
        '[contenteditable="true"]',
        'div[role="textbox"]',
        '.ql-editor',
        '#post-textarea',
        'textarea[placeholder*="正文"]',
        'textarea[placeholder*="内容"]',
      ]);

      if (bodySelector) {
        const hashtags = params.hashtags.map((tag) => `#${tag}`).join(' ');
        const fullText = [params.body, hashtags].filter(Boolean).join('\n\n');
        await browser.typeIntoElement(bodySelector, fullText);
        console.log('[FlowRunner] 正文已填入');
      } else {
        console.warn('[FlowRunner] 未找到正文输入框');
      }

      return true;
    } catch (error) {
      throw new RednoteError(
        'PUBLISH_PREP_FAILED',
        `发布页自动填充失败: ${(error as Error).message}`,
        true,
      );
    } finally {
      browser.disconnect();
    }
  }

  /**
   * 等待 XHS 编辑页加载完成
   * 上传图片后页面会自动从上传区跳转到编辑区（出现标题 + 正文输入框）
   */
  private async waitForEditPage(browser: BrowserRuntime, timeoutMs: number): Promise<boolean> {
    const start = Date.now();
    const checkInterval = 2000;

    while (Date.now() - start < timeoutMs) {
      const found = await browser.evaluate<boolean>(`
        (() => {
          const hasTitle = !!document.querySelector('input[placeholder*="标题"], textarea[placeholder*="标题"], input[maxlength="20"]');
          const hasBody = !!document.querySelector('[contenteditable="true"], div[role="textbox"], .ql-editor');
          return hasTitle || hasBody;
        })()
      `);

      if (found) {
        console.log('[FlowRunner] 编辑页已加载');
        await sleep(1000); // extra settle time
        return true;
      }

      console.log(`[FlowRunner] 编辑页未就绪，等待中... (${Math.round((Date.now() - start) / 1000)}s)`);
      await sleep(checkInterval);
    }

    console.warn(`[FlowRunner] 等待编辑页超时 (${timeoutMs / 1000}s)`);
    return false;
  }

  /**
   * 切换到「上传图文」tab
   * 小红书创作中心默认打开「上传视频」tab，需要点击「上传图文」
   */
  private async switchToImageTextTab(browser: BrowserRuntime): Promise<boolean> {
    // Strategy 1: 点击包含"上传图文"文字的 tab 元素
    const clicked = await browser.evaluate<boolean>(`
      (() => {
        const candidates = document.querySelectorAll('div, span, button, a, li');
        for (const el of candidates) {
          const text = el.textContent?.trim();
          if (text === '上传图文') {
            const rect = el.getBoundingClientRect();
            if (rect.width > 20 && rect.height > 10) {
              el.click();
              return true;
            }
          }
        }
        return false;
      })()
    `);

    if (clicked) {
      console.log('[FlowRunner] 已点击「上传图文」tab');
      await sleep(1500);

      // 验证是否切换成功：检查标题输入框或图片上传区域是否出现
      const verified = await browser.evaluate<boolean>(`
        (() => {
          const hasTitle = !!document.querySelector('input[placeholder*="标题"]');
          const hasImageUpload = !!document.querySelector('input[type="file"][accept*="image"]');
          const hasUploadArea = !!document.querySelector('[class*="upload"][class*="image"], [class*="dragOver"]');
          return hasTitle || hasImageUpload || hasUploadArea;
        })()
      `);

      if (verified) {
        console.log('[FlowRunner] 图文 tab 已确认激活');
        return true;
      }
      console.log('[FlowRunner] 点击了图文 tab 但未检测到图文表单元素，可能需要等待');
      await sleep(2000);
      return true; // 已点击，即使验证失败也继续
    }

    // Strategy 2: 尝试通过 URL 直接导航到图文发布模式
    console.log('[FlowRunner] 未找到图文 tab 文字，尝试 URL 方式...');
    try {
      await browser.navigate('https://creator.xiaohongshu.com/publish/publish?source=web&type=normal', 15000);
      await sleep(3000);
      console.log('[FlowRunner] 已通过 URL 导航到图文模式');
      return true;
    } catch (err) {
      console.warn('[FlowRunner] URL 导航失败:', (err as Error).message);
    }

    return false;
  }

  /**
   * 上传图片到小红书发布页
   * XHS 的上传控件通常不是标准 input[type="file"]，
   * 而是点击上传区域后动态创建隐藏的 file input
   */
  private async uploadImagesToXHS(browser: BrowserRuntime, imagePaths: string[]): Promise<boolean> {
    // Strategy 1: Check for existing file input (may already be present)
    let fileInputSelector = await browser.getFirstExistingSelector([
      'input[type="file"][accept*="image"]',
      'input[type="file"][accept*="video"]',
      'input[type="file"]',
    ]);

    if (fileInputSelector) {
      console.log(`[FlowRunner] 找到现有文件上传控件: ${fileInputSelector}`);
      await this.makeInputVisibleAndUpload(browser, fileInputSelector, imagePaths);
      return true;
    }

    // Strategy 2: Click the upload area to trigger creation of the hidden file input
    console.log('[FlowRunner] 未找到文件上传控件，尝试点击上传区域触发...');
    const uploadAreaClicked = await browser.evaluate<boolean>(`
      (() => {
        // XHS uses upload areas with specific class patterns
        const candidates = [
          ...document.querySelectorAll('[class*="upload"]'),
          ...document.querySelectorAll('[class*="Upload"]'),
          ...document.querySelectorAll('[class*="drag"]'),
          ...document.querySelectorAll('.upload-wrapper'),
          ...document.querySelectorAll('.btn-publish'),
          ...document.querySelectorAll('[class*="addImage"]'),
        ];

        for (const el of candidates) {
          const rect = (el as HTMLElement).getBoundingClientRect();
          if (rect.width > 50 && rect.height > 50) {
            (el as HTMLElement).click();
            return true;
          }
        }
        return false;
      })()
    `);

    if (uploadAreaClicked) {
      await sleep(1500);

      // After clicking, the file input should now exist
      fileInputSelector = await browser.getFirstExistingSelector([
        'input[type="file"][accept*="image"]',
        'input[type="file"][accept*="video"]',
        'input[type="file"]',
      ]);

      if (fileInputSelector) {
        console.log(`[FlowRunner] 点击后找到文件上传控件: ${fileInputSelector}`);
        await this.makeInputVisibleAndUpload(browser, fileInputSelector, imagePaths);
        return true;
      }
    }

    // Strategy 3: Inject a visible file input as fallback
    console.log('[FlowRunner] 尝试注入文件上传控件...');
    const injected = await browser.evaluate<boolean>(`
      (() => {
        const existingInput = document.querySelector('input[type="file"]');
        if (existingInput) {
          existingInput.style.cssText = 'display:block!important;visibility:visible!important;opacity:1!important;position:fixed!important;top:10px!important;left:10px!important;z-index:999999!important;width:300px!important;height:40px!important;';
          return true;
        }
        return false;
      })()
    `);

    if (injected) {
      await sleep(500);
      try {
        await browser.uploadFile('input[type="file"]', imagePaths);
        console.log('[FlowRunner] 通过注入方式上传成功');
        return true;
      } catch (err) {
        console.warn('[FlowRunner] 注入方式上传失败:', (err as Error).message);
      }
    }

    console.warn('[FlowRunner] 所有图片上传策略均失败');
    return false;
  }

  /**
   * 让隐藏的 file input 可见，然后通过 CDP 上传文件
   */
  private async makeInputVisibleAndUpload(
    browser: BrowserRuntime,
    selector: string,
    imagePaths: string[],
  ): Promise<void> {
    // XHS hides the file input — make it visible for CDP DOM.setFileInputFiles
    await browser.evaluate(`
      (() => {
        const input = document.querySelector(${JSON.stringify(selector)});
        if (input) {
          input.style.cssText = 'display:block!important;visibility:visible!important;opacity:1!important;position:fixed!important;top:0!important;left:0!important;z-index:999999!important;';
        }
      })()
    `);
    await sleep(300);

    await browser.uploadFile(selector, imagePaths);
    console.log(`[FlowRunner] 已上传 ${imagePaths.length} 张图片`);
    await sleep(2000); // wait for upload processing
  }

  private async generateSingleImage(
    browser: BrowserRuntime,
    outputDir: string,
    image: PublishImageItem,
  ): Promise<Pick<PublishImageItem, 'attempts' | 'status' | 'errorMessage' | 'filePath'>> {
    let attempts = image.attempts;
    let lastError = '';

    while (attempts < MAX_ATTEMPTS) {
      attempts += 1;

      try {
        // ── Step 1: Navigate to project home (reset between images) ──
        console.log(`[FlowRunner] 图片 ${image.index} 第 ${attempts} 次尝试 — 导航到 Flow 项目主页`);
        await browser.navigate(this.flowProjectUrl, 20000);
        await sleep(3000); // SPA settle time
        await this.assertFlowPageLoaded(browser);

        // ── Step 2: Find & fill prompt input ──
        // Flow uses a contenteditable div[role="textbox"], not textarea
        const promptSelector = await browser.getFirstExistingSelector([
          'div[role="textbox"]',
          'textarea[placeholder*="Prompt"]',
          'textarea',
          '[contenteditable="true"]',
        ]);

        if (!promptSelector) {
          throw new RednoteError('FLOW_GENERATION_FAILED', '未找到 Flow Prompt 输入框', true);
        }

        console.log(`[FlowRunner] 使用输入选择器: ${promptSelector}`);
        await this.fillPromptInput(browser, promptSelector, image.rewrittenPrompt);
        await sleep(500);

        // Verify the prompt was actually entered (React state sync check)
        const inputVerified = await browser.evaluate<boolean>(`
          (() => {
            const el = document.querySelector(${JSON.stringify(promptSelector)});
            if (!el) return false;
            const text = (
              el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
                ? el.value
                : (el.textContent || el.innerText || '')
            ).trim();
            return text.length > 10;
          })()
        `);

        if (!inputVerified) {
          console.warn('[FlowRunner] Prompt 输入验证失败，文本未正确填入');
          throw new RednoteError('FLOW_GENERATION_FAILED', 'Prompt 输入验证失败，文本未正确填入', true);
        }

        console.log('[FlowRunner] Prompt 已填入并验证');

        const existingBoardState = await this.snapshotFlowBoardState(browser);

        // ── Step 3: Click submit button ──
        // Flow uses Material Icons — button text contains icon ligature "arrow_forward"
        const submitClicked = await this.clickFlowSubmitButton(browser);

        if (!submitClicked) {
          throw new RednoteError('FLOW_GENERATION_FAILED', '未找到 Flow 提交生成按钮', true);
        }

        console.log('[FlowRunner] 已点击生成按钮，等待生成…');
        await sleep(2000);

        // ── Step 4: Check for blocking issues ──
        const gateState = await browser.evaluate<{ hasRecaptcha: boolean; promptEmptyError: boolean }>(`
          (() => {
            const text = document.body?.innerText || '';
            return {
              hasRecaptcha: text.includes('reCAPTCHA') || text.includes('Could not connect to the reCAPTCHA service'),
              promptEmptyError: text.includes('プロンプトを入力してください')
                || text.includes('请输入提示词')
                || text.includes('Enter a prompt'),
            };
          })()
        `);

        if (gateState.hasRecaptcha) {
          throw new RednoteError(
            'FLOW_GENERATION_FAILED',
            'Flow 被 reCAPTCHA 阻塞，请在 Flow 页面手动完成验证并刷新后重试',
            false,
          );
        }

        if (gateState.promptEmptyError) {
          throw new RednoteError('FLOW_GENERATION_FAILED', 'Flow 报错提示词为空，需调整输入方式', true);
        }

        // ── Step 5: Wait for generation to complete ──
        // Flow has two-phase UI:
        //   - Project home: image cards appear after generation
        //   - Edit view: accessed by clicking a card, has the download button
        await this.waitForGeneratedImageReady(browser, existingBoardState, 120000);

        // ── Step 6: Download the image ──
        const downloadsDir = resolve(process.env.HOME ?? '', 'Downloads');
        await browser.configureDownloads(downloadsDir);
        const before = this.snapshotDownloads(downloadsDir);

        const downloadClicked = await this.clickDownloadButton(browser);
        if (!downloadClicked) {
          throw new RednoteError('FLOW_DOWNLOAD_FAILED', '未找到 Flow 下载按钮', true);
        }

        console.log('[FlowRunner] 已点击下载按钮，等待文件写入…');

        // ── Step 7: Wait for downloaded file ──
        const downloaded = await this.waitForDownloadedFile(downloadsDir, before, 25000);
        if (!downloaded) {
          throw new RednoteError('FLOW_DOWNLOAD_FAILED', '下载超时，未检测到图片文件', true);
        }

        const ext = inferFileExtension(downloaded);
        const target = buildImageFilePath(outputDir, image.index, ext);
        moveDownloadedImage(downloaded, target);

        console.log(`[FlowRunner] 图片 ${image.index} 生成成功: ${target}`);

        return {
          attempts,
          status: 'success',
          filePath: target,
        };
      } catch (error) {
        lastError = (error as Error).message;
        console.error(`[FlowRunner] 图片 ${image.index} 第 ${attempts} 次失败: ${lastError}`);

        if (lastError.includes('reCAPTCHA')) {
          return {
            attempts,
            status: 'failed',
            errorMessage: lastError,
          };
        }

        if (attempts >= MAX_ATTEMPTS) {
          return {
            attempts,
            status: 'failed',
            errorMessage: lastError,
          };
        }

        await sleep(2000);
      }
    }

    return {
      attempts,
      status: 'failed',
      errorMessage: lastError || '未知错误',
    };
  }

  private async fillPromptInput(browser: BrowserRuntime, selector: string, text: string): Promise<void> {
    await browser.focusElement(selector);
    await browser.selectElementText(selector);
    await browser.pressKey('Backspace');
    await browser.insertText(text);
  }

  private async assertFlowPageLoaded(browser: BrowserRuntime): Promise<void> {
    const pageState = await browser.evaluate<{ url: string; text: string }>(`
      (() => ({
        url: location.href,
        text: (document.body?.innerText || '').slice(0, 1000),
      }))()
    `);

    const errorMatch = pageState.text.match(/ERR_[A-Z0-9_]+/);
    if (pageState.url.startsWith('chrome-error://') || errorMatch) {
      throw new RednoteError(
        'FLOW_GENERATION_FAILED',
        `Flow 页面加载失败${errorMatch ? `: ${errorMatch[0]}` : ''}，请确认 labs.google 可在 Chrome 中访问后重试`,
        true,
      );
    }

    const text = pageState.text.toLowerCase();
    const isLandingPage = text.includes('where the next wave of storytelling happens')
      || text.includes('sign in with google')
      || text.includes('start creating');
    const isUnavailablePage = text.includes('isn’t available in your country yet')
      || text.includes("isn't available in your country yet")
      || text.includes('not available in your country yet');

    if (isLandingPage || isUnavailablePage) {
      throw new RednoteError(
        'FLOW_GENERATION_FAILED',
        '未进入 Flow 工作台，请在自动化 Chrome 中登录 Google 并确认当前节点可使用 Flow 后重试',
        true,
      );
    }
  }

  private async clickFlowSubmitButton(browser: BrowserRuntime): Promise<boolean> {
    const point = await browser.evaluate<{ x?: number; y?: number } | null>(`
      (() => {
        const buttons = Array.from(document.querySelectorAll('button,[role="button"]'));
        const target = buttons.find((el) => {
          const rect = el.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) return false;
          if (el instanceof HTMLButtonElement && el.disabled) return false;
          const text = (el.textContent || '').trim().toLowerCase();
          return text.includes('arrow_forward')
            || text.includes('generate')
            || text.includes('生成')
            || text.includes('作成');
        });
        if (!target) return null;
        const rect = target.getBoundingClientRect();
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      })()
    `);

    if (typeof point?.x !== 'number' || typeof point.y !== 'number') return false;
    await browser.clickAt(point.x, point.y);
    return true;
  }

  private async clickDownloadSizeOption(browser: BrowserRuntime): Promise<void> {
    const point = await browser.evaluate<{ x?: number; y?: number } | null>(`
      (() => {
        const allElements = Array.from(document.querySelectorAll('button, [role="button"], a'));
        const target = allElements.find(el => {
          const rect = el.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) return false;
          const text = (el.textContent || '').toLowerCase().trim();
          return text.includes('original size')
            || text.includes('原始')
            || text.includes('元のサイズ')
            || /^1k/.test(text);
        });
        if (!target) return null;
        const rect = target.getBoundingClientRect();
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      })()
    `);

    if (typeof point?.x !== 'number' || typeof point.y !== 'number') return;
    await browser.clickAt(point.x, point.y);
  }

  private async snapshotFlowBoardState(browser: BrowserRuntime): Promise<FlowBoardState> {
    const [imageSources, failureCount] = await Promise.all([
      this.snapshotVisibleImageSources(browser),
      this.countVisibleFailureCards(browser),
    ]);
    return { imageSources, failureCount };
  }

  private async snapshotVisibleImageSources(browser: BrowserRuntime): Promise<string[]> {
    return browser.evaluate<string[]>(`
      (() => {
        return Array.from(document.querySelectorAll('img'))
          .filter((img) => {
            const rect = img.getBoundingClientRect();
            return rect.width > 50 && rect.height > 50;
          })
          .map((img) => img.currentSrc || img.src)
          .filter(Boolean);
      })()
    `);
  }

  private async countVisibleFailureCards(browser: BrowserRuntime): Promise<number> {
    return browser.evaluate<number>(`
      (() => {
        return Array.from(document.querySelectorAll('[role="button"], button, a, div'))
          .filter((el) => {
            const rect = el.getBoundingClientRect();
            if (rect.width <= 50 || rect.height <= 50) return false;
            const text = (el.textContent || '').toLowerCase();
            return text.includes('warning') && text.includes('failure');
          })
          .length;
      })()
    `);
  }

  private async waitForGeneratedImageReady(
    browser: BrowserRuntime,
    existingBoardState: FlowBoardState,
    timeoutMs: number,
  ): Promise<void> {
    const start = Date.now();

    while (Date.now() - start < timeoutMs) {
      if (await this.hasDownloadButton(browser)) {
        console.log('[FlowRunner] 下载按钮已在当前页面可用');
        return;
      }

      const failureCount = await this.countVisibleFailureCards(browser);
      if (failureCount > existingBoardState.failureCount) {
        throw new RednoteError('FLOW_GENERATION_FAILED', 'Flow 返回生成失败，请在 Flow 页面查看失败原因后重试', true);
      }

      const clickedCard = await this.clickNewestGeneratedImageCard(browser, existingBoardState.imageSources);
      if (clickedCard) {
        console.log('[FlowRunner] 已点击新生成图片卡片，等待编辑视图加载');
        await sleep(3000);
        await this.waitForDownloadAvailable(browser, 30000);
        return;
      }

      await sleep(2000);
    }

    throw new RednoteError(
      'FLOW_GENERATION_FAILED',
      `等待图片生成超时（${Math.round(timeoutMs / 1000)}s），Flow 未出现新图片卡片`,
      true,
    );
  }

  private async clickNewestGeneratedImageCard(
    browser: BrowserRuntime,
    existingImageSources: string[],
  ): Promise<boolean> {
    const point = await browser.evaluate<{ x?: number; y?: number } | null>(`
      (() => {
        const existing = new Set(${JSON.stringify(existingImageSources)});
        const candidates = Array.from(document.querySelectorAll('img')).filter((img) => {
          const rect = img.getBoundingClientRect();
          const src = img.currentSrc || img.src;
          return rect.width > 50 && rect.height > 50 && src && !existing.has(src);
        });
        if (candidates.length === 0) return null;

        const img = candidates[candidates.length - 1];
        const clickable = img.closest('[role="button"], a, button') || img;
        const rect = clickable.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return null;
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      })()
    `);

    if (typeof point?.x !== 'number' || typeof point.y !== 'number') return false;
    await browser.clickAt(point.x, point.y);
    await sleep(500);
    await this.clickDownloadSizeOption(browser);
    return true;
  }

  /**
   * 轮询等待下载按钮文本出现（大小写不敏感）
   */
  private async waitForDownloadAvailable(browser: BrowserRuntime, timeoutMs: number): Promise<void> {
    const start = Date.now();

    while (Date.now() - start < timeoutMs) {
      if (await this.hasDownloadButton(browser)) return;
      await sleep(2000);
    }

    throw new RednoteError('FLOW_GENERATION_FAILED', `等待图片生成超时（${Math.round(timeoutMs / 1000)}s）`, true);
  }

  private async hasDownloadButton(browser: BrowserRuntime): Promise<boolean> {
    return browser.evaluate<boolean>(`
      (() => {
        const text = (document.body?.innerText || '').toLowerCase();
        return text.includes('download') || text.includes('下载') || text.includes('ダウンロード');
      })()
    `);
  }

  /**
   * 点击下载按钮（兼容 Material Icon ligature 和国际化文本）
   */
  private async clickDownloadButton(browser: BrowserRuntime): Promise<boolean> {
    const point = await browser.evaluate<{ x?: number; y?: number } | null>(`
      (() => {
        const allElements = Array.from(document.querySelectorAll('button, [role="button"], a'));
        const target = allElements.find(el => {
          const rect = el.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) return false;
          const text = (el.textContent || '').toLowerCase().trim();
          return text.includes('download') || text.includes('下载') || text.includes('ダウンロード');
        });
        if (!target) return null;
        const rect = target.getBoundingClientRect();
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      })()
    `);

    if (typeof point?.x !== 'number' || typeof point.y !== 'number') return false;
    await browser.clickAt(point.x, point.y);
    await sleep(500);
    await this.clickDownloadSizeOption(browser);
    return true;
  }


  private snapshotDownloads(downloadsDir: string): Set<string> {
    if (!existsSync(downloadsDir)) return new Set<string>();

    const files = readdirSync(downloadsDir)
      .map((name) => resolve(downloadsDir, name))
      .filter((path) => {
        const lower = path.toLowerCase();
        return lower.endsWith('.png') || lower.endsWith('.jpg') || lower.endsWith('.jpeg') || lower.endsWith('.webp');
      });

    return new Set(files);
  }

  private async waitForDownloadedFile(
    downloadsDir: string,
    before: Set<string>,
    timeoutMs: number,
  ): Promise<string | null> {
    const started = Date.now();

    while (Date.now() - started < timeoutMs) {
      if (!existsSync(downloadsDir)) {
        await sleep(300);
        continue;
      }

      const candidates = readdirSync(downloadsDir)
        .map((name) => resolve(downloadsDir, name))
        .filter((path) => {
          const lower = path.toLowerCase();
          return (lower.endsWith('.png') || lower.endsWith('.jpg') || lower.endsWith('.jpeg') || lower.endsWith('.webp')) && !before.has(path);
        })
        .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);

      if (candidates.length > 0) return candidates[0];
      await sleep(300);
    }

    return null;
  }
}
