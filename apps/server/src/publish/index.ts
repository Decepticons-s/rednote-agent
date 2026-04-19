import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  PreparePublishRequest,
  PublishStatusResponse,
  RetryImageRequest,
} from './publish-types.js';
import { PublishPrepareService } from './prepare-service.js';

const __publish_dirname = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(__publish_dirname, '../../../..');

const FLOW_PROJECT_URL = process.env.FLOW_PROJECT_URL
  ?? 'https://labs.google/fx/tools/flow/project/4fe28d5c-5638-4e8c-9df0-281d073857cc';

export const publishPrepareService = new PublishPrepareService({
  dataDir: resolve(projectRoot, process.env.DATA_DIR ?? 'data'),
  flowProjectUrl: FLOW_PROJECT_URL,
});

export type {
  PreparePublishRequest,
  RetryImageRequest,
  PublishStatusResponse,
};
