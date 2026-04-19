import type { PublishImageItem, PublishReadyArtifact, PublishPrepStatus } from './index';

interface PublishStatusResponse {
  status: PublishPrepStatus;
  artifact?: PublishReadyArtifact;
  lastError?: string;
  message?: string;
}

interface PublishPrepareResponse {
  status: PublishPrepStatus;
  artifact: PublishReadyArtifact;
  images: PublishImageItem[];
}

async function readErrorMessage(res: Response): Promise<string> {
  const raw = await res.text();
  if (!raw) return `请求失败 (${res.status})`;

  try {
    const parsed = JSON.parse(raw) as { error?: string; message?: string };
    return parsed.error ?? parsed.message ?? raw;
  } catch {
    return raw;
  }
}

export async function apiPreparePublish(draftId: string): Promise<PublishPrepareResponse> {
  const res = await fetch('/api/publish/prepare', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ draftId }),
  });

  if (!res.ok) {
    throw new Error(await readErrorMessage(res));
  }

  return res.json() as Promise<PublishPrepareResponse>;
}

export async function apiRetryImage(draftId: string, imageIndex: number): Promise<PublishPrepareResponse> {
  const res = await fetch('/api/publish/retry-image', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ draftId, imageIndex }),
  });

  if (!res.ok) {
    throw new Error(await readErrorMessage(res));
  }

  return res.json() as Promise<PublishPrepareResponse>;
}

export async function apiGetPublishStatus(draftId: string): Promise<PublishStatusResponse> {
  const res = await fetch(`/api/publish/status?draftId=${encodeURIComponent(draftId)}`);

  if (!res.ok) {
    throw new Error(await readErrorMessage(res));
  }

  return res.json() as Promise<PublishStatusResponse>;
}
