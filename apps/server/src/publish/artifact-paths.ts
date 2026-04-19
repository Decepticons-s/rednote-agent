import { mkdirSync, renameSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';

export function slugifyTopicTitle(topicTitle: string): string {
  return topicTitle
    .trim()
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80) || 'untitled-topic';
}

export function buildDraftOutputDir(baseDataDir: string, topicTitle: string, nowIso: string): string {
  const datePart = nowIso.slice(0, 10);
  const slug = slugifyTopicTitle(topicTitle);
  return resolve(baseDataDir, 'drafts', `${datePart}-${slug}`);
}

export function ensureImagesDir(outputDir: string): string {
  const imagesDir = resolve(outputDir, 'images');
  mkdirSync(imagesDir, { recursive: true });
  return imagesDir;
}

export function buildImageFilePath(outputDir: string, index: number, extension: string = 'png'): string {
  const safeExt = extension.replace(/^\./, '') || 'png';
  const fileName = `${String(index).padStart(3, '0')}.${safeExt}`;
  return resolve(outputDir, 'images', fileName);
}

export function moveDownloadedImage(downloadPath: string, targetPath: string): void {
  mkdirSync(dirname(targetPath), { recursive: true });
  renameSync(downloadPath, targetPath);
}

export function inferFileExtension(filePath: string): string {
  const name = basename(filePath).toLowerCase();
  if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return 'jpg';
  if (name.endsWith('.webp')) return 'webp';
  return 'png';
}
