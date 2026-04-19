import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { PublishImageItem, PublishReadyArtifact } from '../../../../packages/shared/src/types.js';

interface ManifestFile {
  images: PublishImageItem[];
  updatedAt: string;
}

export function ensureOutputDirs(outputDir: string): { outputDir: string; imagesDir: string } {
  const imagesDir = resolve(outputDir, 'images');
  mkdirSync(imagesDir, { recursive: true });
  return { outputDir, imagesDir };
}

export function writePublishReadyTxt(outputDir: string, body: string): string {
  const filePath = resolve(outputDir, 'publish-ready.txt');
  writeFileSync(filePath, body, 'utf-8');
  return filePath;
}

export function writePublishReadyJson(outputDir: string, artifact: PublishReadyArtifact): string {
  const filePath = resolve(outputDir, 'publish-ready.json');
  writeFileSync(filePath, JSON.stringify(artifact, null, 2), 'utf-8');
  return filePath;
}

export function writeManifest(outputDir: string, images: PublishImageItem[]): string {
  const filePath = resolve(outputDir, 'manifest.json');
  const manifest: ManifestFile = {
    images,
    updatedAt: new Date().toISOString(),
  };
  writeFileSync(filePath, JSON.stringify(manifest, null, 2), 'utf-8');
  return filePath;
}

export function loadManifest(outputDir: string): PublishImageItem[] {
  const filePath = resolve(outputDir, 'manifest.json');
  if (!existsSync(filePath)) return [];

  const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as ManifestFile;
  return parsed.images ?? [];
}
