import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { BrowserRuntime } from './browser.js';

interface SentMessage {
  id: number;
  method: string;
  params?: Record<string, unknown>;
}

class FakeWebSocket {
  static OPEN = 1;
  static instances: FakeWebSocket[] = [];

  readyState = FakeWebSocket.OPEN;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onclose: (() => void) | null = null;
  sent: SentMessage[] = [];

  constructor(public url: string) {
    FakeWebSocket.instances.push(this);
    queueMicrotask(() => this.onopen?.());
  }

  send(payload: string): void {
    const message = JSON.parse(payload) as SentMessage;
    this.sent.push(message);
    const result = message.method === 'Runtime.evaluate'
      ? { result: { value: { x: 42, y: 24 } } }
      : {};
    this.onmessage?.({
      data: JSON.stringify({
        id: message.id,
        result,
      }),
    });
  }

  close(): void {
    this.readyState = 3;
    this.onclose?.();
  }
}

const originalFetch = globalThis.fetch;
const originalWebSocket = globalThis.WebSocket;
const originalCdpPort = process.env.CDP_PORT;

describe('BrowserRuntime CDP input primitives', () => {
  beforeEach(() => {
    FakeWebSocket.instances = [];
    process.env.CDP_PORT = '19825';
    globalThis.fetch = (async () => ({
      ok: true,
      json: async () => [
        {
          id: 'page-1',
          type: 'page',
          url: 'https://labs.google/fx',
          title: 'Flow',
          webSocketDebuggerUrl: 'ws://127.0.0.1/devtools/page/page-1',
        },
      ],
    })) as unknown as typeof fetch;
    globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalWebSocket;
    if (originalCdpPort === undefined) {
      delete process.env.CDP_PORT;
    } else {
      process.env.CDP_PORT = originalCdpPort;
    }
  });

  it('dispatches focused text insertion through CDP instead of DOM mutation', async () => {
    const browser = new BrowserRuntime();
    await browser.connect();

    await browser.insertText('hello flow');

    const ws = FakeWebSocket.instances[0];
    assert.ok(ws);
    assert.ok(
      ws.sent.some((msg) => msg.method === 'Input.insertText' && msg.params?.text === 'hello flow'),
    );
  });

  it('can click an element center with real mouse events', async () => {
    const browser = new BrowserRuntime();
    await browser.connect();

    await browser.clickElementCenter('button[data-submit="true"]');

    const ws = FakeWebSocket.instances[0];
    assert.ok(ws);
    const mouseEvents = ws.sent.filter((msg) => msg.method === 'Input.dispatchMouseEvent');
    assert.deepEqual(mouseEvents.map((msg) => msg.params?.type), [
      'mouseMoved',
      'mousePressed',
      'mouseReleased',
    ]);
  });
});
