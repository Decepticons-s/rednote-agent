import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { FlowRunner } from './flow-runner.js';

describe('FlowRunner generation readiness', () => {
  it('reports Chrome network error pages before looking for Flow controls', async () => {
    const runner = new FlowRunner({ flowProjectUrl: 'https://labs.google/fx/project/test' });
    const fakeBrowser = {
      evaluate: async () => ({
        url: 'chrome-error://chromewebdata/',
        text: 'This site can’t be reached ERR_CONNECTION_CLOSED',
      }),
    };

    await assert.rejects(
      () => (runner as any).assertFlowPageLoaded(fakeBrowser),
      /Flow 页面加载失败.*ERR_CONNECTION_CLOSED/,
    );
  });

  it('reports landing or availability pages before filling prompts', async () => {
    const runner = new FlowRunner({ flowProjectUrl: 'https://labs.google/fx/project/test' });
    const fakeBrowser = {
      evaluate: async () => ({
        url: 'https://labs.google/fx/tools/flow/project/test#pricing',
        text: 'Where the next wave of storytelling happens Sign in with Google This tool isn’t available in your country yet',
      }),
    };

    await assert.rejects(
      () => (runner as any).assertFlowPageLoaded(fakeBrowser),
      /未进入 Flow 工作台/,
    );
  });

  it('fails fast when Flow adds a failed generation card', async () => {
    const runner = new FlowRunner({ flowProjectUrl: 'https://labs.google/fx/project/test' });
    const fakeBrowser = {
      evaluate: async (expression: string) => {
        if (expression.includes('download')) return false;
        if (expression.includes('warning') && expression.includes('failure')) return 1;
        return null;
      },
      clickAt: async () => {
        throw new Error('should not click when generation failed');
      },
    };

    await assert.rejects(
      () => (runner as any).waitForGeneratedImageReady(
        fakeBrowser,
        { imageSources: [], failureCount: 0 },
        1,
      ),
      /Flow 返回生成失败/,
    );
  });
});
