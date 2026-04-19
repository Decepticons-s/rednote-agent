import type { PublishImageItem, PublishPrepStatus, PublishReadyArtifact } from '../../../../packages/shared/src/types.js';

export interface PreparePublishRequest {
  draftId: string;
}

export interface RetryImageRequest {
  draftId: string;
  imageIndex: number;
}

export interface PublishStatusResponse {
  status: PublishPrepStatus;
  artifact?: PublishReadyArtifact;
  lastError?: string;
  message?: string;
}

export interface PublishPrepareResponse {
  status: PublishPrepStatus;
  artifact: PublishReadyArtifact;
  images: PublishImageItem[];
}
