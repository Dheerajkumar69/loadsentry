import crypto from 'node:crypto';
import net from 'node:net';
import { and, eq, gt, inArray } from 'drizzle-orm';
import { isBlockedAddress } from '@loadsentry/safety-policy';
import type { Database } from '../db/connection.js';
import { testRuns, webhooks } from '../db/schema.js';
import type { Config } from '../config.js';
import { isPrivateAddress } from './url-validator.js';

export type WebhookEventType = 'run.completed' | 'run.failed' | 'run.aborted' | 'slo.regression';

export interface WebhookPayloadData {
  runId: string;
  targetId: string;
  state: string;
  outcome: string | null;
  stopReason?: string | null;
  summary?: Record<string, unknown> | null;
}

export function validateWebhookUrl(rawUrl: string, allowPrivate: boolean): string | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return 'Invalid webhook URL';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return 'Webhook URL must use http:// or https://';
  }
  const cleanHost = parsed.hostname.replace(/^\[|\]$/g, '');
  if (!allowPrivate && (isPrivateAddress(cleanHost) || (net.isIP(cleanHost) !== 0 && isBlockedAddress(cleanHost).blocked))) {
    return 'Webhook URL cannot target private or loopback addresses when ALLOW_PRIVATE_TARGETS is false';
  }
  return null;
}

function formatWebhookBody(
  provider: string,
  event: WebhookEventType,
  data: WebhookPayloadData
): string {
  const title = `LoadSentry ${event}: Run ${data.runId.slice(0, 8)} (${data.outcome ?? data.state})`;
  if (provider === 'slack') {
    return JSON.stringify({
      text: title,
      blocks: [
        {
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: `*${title}*\n• State: \`${data.state}\`\n• Outcome: \`${data.outcome ?? 'n/a'}\`${data.stopReason ? `\n• Reason: ${data.stopReason}` : ''}`,
          },
        },
      ],
    });
  }
  if (provider === 'discord') {
    return JSON.stringify({
      content: title,
      embeds: [
        {
          title,
          color: data.outcome === 'pass' ? 0x22c55e : 0xef4444,
          fields: [
            { name: 'State', value: data.state, inline: true },
            { name: 'Outcome', value: data.outcome ?? 'n/a', inline: true },
          ],
          timestamp: new Date().toISOString(),
        },
      ],
    });
  }
  return JSON.stringify({
    event,
    timestamp: new Date().toISOString(),
    data,
  });
}

export async function deliverWebhook(
  db: Database,
  webhook: typeof webhooks.$inferSelect,
  event: WebhookEventType,
  data: WebhookPayloadData,
  allowPrivate: boolean
): Promise<{ statusCode: number | null; error: string | null }> {
  const urlError = validateWebhookUrl(webhook.url, allowPrivate);
  if (urlError) {
    await db
      .update(webhooks)
      .set({ lastDeliveredAt: new Date(), lastStatusCode: null, lastError: urlError, updatedAt: new Date() })
      .where(eq(webhooks.id, webhook.id));
    return { statusCode: null, error: urlError };
  }

  const body = formatWebhookBody(webhook.provider, event, data);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'LoadSentry-Webhook/1.0',
    'X-LoadSentry-Event': event,
  };

  if (webhook.encryptedSecret && webhook.provider === 'json') {
    const sig = crypto.createHmac('sha256', webhook.encryptedSecret).update(body).digest('hex');
    headers['X-LoadSentry-Signature-256'] = `sha256=${sig}`;
  }

  try {
    const resp = await fetch(webhook.url, {
      method: 'POST',
      headers,
      body,
      signal: AbortSignal.timeout(5000),
    });
    const errText = resp.ok ? null : `HTTP ${resp.status}`;
    await db
      .update(webhooks)
      .set({
        lastDeliveredAt: new Date(),
        lastStatusCode: resp.status,
        lastError: errText,
        updatedAt: new Date(),
      })
      .where(eq(webhooks.id, webhook.id));
    return { statusCode: resp.status, error: errText };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Webhook delivery failed';
    await db
      .update(webhooks)
      .set({
        lastDeliveredAt: new Date(),
        lastStatusCode: null,
        lastError: msg,
        updatedAt: new Date(),
      })
      .where(eq(webhooks.id, webhook.id));
    return { statusCode: null, error: msg };
  }
}

export async function dispatchWebhookEvent(
  db: Database,
  config: Config,
  event: WebhookEventType,
  data: WebhookPayloadData
): Promise<void> {
  const enabledWebhooks = await db.select().from(webhooks).where(eq(webhooks.enabled, true));
  for (const wh of enabledWebhooks) {
    const events = Array.isArray(wh.events) ? (wh.events as string[]) : [];
    if (events.includes(event)) {
      await deliverWebhook(db, wh, event, data, config.ALLOW_PRIVATE_TARGETS);
    }
  }
}

export function startWebhookPoller(db: Database, config: Config): () => void {
  let lastCheckedAt = new Date();
  const interval = setInterval(async () => {
    try {
      const now = new Date();
      const finished = await db
        .select()
        .from(testRuns)
        .where(
          and(
            inArray(testRuns.state, ['completed', 'failed', 'aborted']),
            gt(testRuns.finishedAt, lastCheckedAt)
          )
        );
      lastCheckedAt = now;

      for (const run of finished) {
        const event: WebhookEventType =
          run.state === 'aborted'
            ? 'run.aborted'
            : run.state === 'failed'
              ? 'run.failed'
              : run.outcome === 'fail'
                ? 'slo.regression'
                : 'run.completed';
        await dispatchWebhookEvent(db, config, event, {
          runId: run.id,
          targetId: run.targetId,
          state: run.state,
          outcome: run.outcome,
          stopReason: run.stopReason,
          summary: (run.summary as Record<string, unknown> | null) ?? null,
        });
      }
    } catch {
      // Ignore transient polling errors
    }
  }, 15_000);
  interval.unref();
  return () => clearInterval(interval);
}
