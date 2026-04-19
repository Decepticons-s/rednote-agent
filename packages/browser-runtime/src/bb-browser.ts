// ============================================================
// bb-browser CLI 封装
// 调用 bb-browser site 命令获取结构化数据
// ============================================================

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RednoteError, safeParseJSON } from '@rednote/shared';

export interface BBBrowserOptions {
  /** bb-browser 可执行文件路径，默认 'bb-browser' */
  bin?: string;
  /** 超时时间（毫秒），默认 30000 */
  timeout?: number;
  /** BB_HOME 目录，bb-browser 的 site adapters 存储位置 */
  bbHome?: string;
}

/**
 * bb-browser CLI 封装
 * 通过调用 bb-browser site 命令获得结构化 JSON 数据
 * bb-browser 自动管理浏览器实例和登录态
 */
export class BBBrowserClient {
  private bin: string;
  private timeout: number;
  private bbHome: string | undefined;

  constructor(options?: BBBrowserOptions) {
    this.bin = options?.bin ?? 'bb-browser';
    this.timeout = options?.timeout ?? 30000;
    this.bbHome = options?.bbHome ?? process.env.BB_HOME;
  }

  /**
   * 执行 bb-browser site 命令
   */
  async site<T = unknown>(command: string, ...args: string[]): Promise<T> {
    const fullArgs = ['site', command, ...args, '--json'];
    return this.exec<T>(fullArgs);
  }

  /**
   * 执行 bb-browser 命令（通用）
   */
  async exec<T = unknown>(args: string[]): Promise<T> {
    return new Promise((resolve, reject) => {
      // 确保 PATH 包含 node 所在目录
      const nodeBinDir = process.execPath.replace(/\/[^/]+$/, '');
      const envPath = process.env.PATH ?? '';
      const fullPath = envPath.includes(nodeBinDir) ? envPath : `${nodeBinDir}:${envPath}`;

      // 确保 CDP URL、BB_HOME 传到子进程
      const env: Record<string, string | undefined> = {
        ...process.env,
        PATH: fullPath,
      };
      // CDP URL（仅在用户显式设置时透传，避免被 .env 中的旧端口污染）
      if (process.env.BB_BROWSER_CDP_URL) {
        env.BB_BROWSER_CDP_URL = process.env.BB_BROWSER_CDP_URL;
      }
      // BB_HOME: site adapters 目录
      if (this.bbHome) {
        env.BB_HOME = this.bbHome;
      }

      const child = execFile(
        this.bin,
        args,
        {
          timeout: this.timeout,
          maxBuffer: 10 * 1024 * 1024, // 10MB
          env,
        },
        (error, stdout, stderr) => {
          if (error) {
            const detail = [
              `cmd: ${this.bin} ${args.join(' ')}`,
              `exit: ${(error as any).code}`,
              stderr ? `stderr: ${stderr.trim()}` : null,
              stdout ? `stdout: ${stdout.trim().slice(0, 200)}` : null,
              `BB_HOME: ${env.BB_HOME ?? '(not set)'}`,
              `BB_BROWSER_CDP_URL: ${env.BB_BROWSER_CDP_URL ?? '(not set)'}`,
            ].filter(Boolean).join('\n');

            // 检查是否是 daemon 未启动
            if (stderr?.includes('daemon') || stderr?.includes('ECONNREFUSED')) {
              reject(new RednoteError(
                'BROWSER_NOT_CONNECTED',
                `bb-browser daemon 未启动。\n${detail}`,
                true,
              ));
              return;
            }
            reject(new RednoteError(
              'BROWSER_NAVIGATION_FAILED',
              `bb-browser 命令失败:\n${detail}`,
              true,
            ));
            return;
          }

          const trimmed = stdout.trim();
          if (!trimmed) {
            resolve(null as T);
            return;
          }

          const parsed = safeParseJSON<T>(trimmed);
          if (parsed === null) {
            // 可能返回的是纯文本
            resolve(trimmed as unknown as T);
            return;
          }

          // 检查 bb-browser 的错误响应 {"success":false,"error":"..."}
          if (typeof parsed === 'object' && parsed !== null && (parsed as any).success === false) {
            const errMsg = (parsed as any).error ?? 'Unknown bb-browser error';
            const hint = (parsed as any).hint ?? '';
            reject(new RednoteError(
              'BROWSER_NAVIGATION_FAILED',
              `bb-browser 返回错误: ${errMsg}${hint ? `\n提示: ${hint}` : ''}`,
              true,
            ));
            return;
          }

          // 如果返回 {success:true, data:...}，解包 data
          if (typeof parsed === 'object' && parsed !== null && (parsed as any).success === true && 'data' in (parsed as any)) {
            resolve((parsed as any).data as T);
            return;
          }

          resolve(parsed);
        },
      );
    });
  }

  /**
   * 检查 bb-browser daemon 是否运行
   */
  async isRunning(): Promise<boolean> {
    try {
      await this.exec(['status']);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * 获取可用的 site adapter 列表
   */
  async listSites(): Promise<string[]> {
    try {
      const result = await this.exec<string[]>(['site', 'list', '--json']);
      return result ?? [];
    } catch {
      return [];
    }
  }
}
