import { createWorkBuddyCloud } from '@tencent-ai/workbuddy-cloud-sdk';
import type { Database } from './database.types';

// Local, optional browser configuration. A fresh checkout has no cloud account.
type CloudConfig = { endpoint: string; oauthRelayBaseUrl: string; publishableKey: string };
const configPath = '../data/cloud-config.json';
const cfg = import.meta.glob<CloudConfig>('../data/cloud-config.json', {
  eager: true, import: 'default',
})[configPath];

export const cloud = cfg ? createWorkBuddyCloud<Database>({
  endpoint: cfg.endpoint,
  oauthRelayBaseUrl: cfg.oauthRelayBaseUrl,
  publishableKey: cfg.publishableKey,
}) : undefined;
