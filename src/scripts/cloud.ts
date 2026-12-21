import { createWorkBuddyCloud } from '@tencent-ai/workbuddy-cloud-sdk';
import cfg from '../data/cloud-config.json';
import type { Database } from './database.types';

export const cloud = createWorkBuddyCloud<Database>({
  endpoint: cfg.endpoint,
  oauthRelayBaseUrl: cfg.oauthRelayBaseUrl,
  publishableKey: cfg.publishableKey,
});
