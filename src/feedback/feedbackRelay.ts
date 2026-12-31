/**
 * Posting a reviewed feedback issue straight from the phone to the Ghostex feedback relay
 * (`POST https://feedback.ghostex.dev/v1/feedback`), which stores the screenshots and files
 * the GitHub issue.
 *
 * CDXC:Feedback 2026-10-16 WHY:
 * Phone users often report that they cannot reach their computer, so Send Bug / Feedback on
 * the phone posts to the relay itself rather than through gxserver. The relay needs only its
 * public app key (it ships in every build and is not a secret), JSON, and a `client` of
 * `mobile` with the app's version and the phone's OS; it takes `desktop`, `web` or `mobile`,
 * so iOS and Android are told apart in `os`.
 * SEE-ALSO: server/src/feedback/relay.rs (the computer's post, its app key and the error
 * sentences mirrored here), the relay checkout's src/validate.ts (the limits).
 */

import { Platform } from 'react-native';

import { runningAppVersion } from '../updates/overTheAir';
import type { FeedbackImage } from './feedbackImages';

/** `EXPO_PUBLIC_GHOSTEX_FEEDBACK_RELAY_URL` points a development build at a local mock relay,
 * as `GHOSTEX_FEEDBACK_RELAY_URL` does for gxserver. */
const FEEDBACK_RELAY_URL = (
  process.env.EXPO_PUBLIC_GHOSTEX_FEEDBACK_RELAY_URL || 'https://feedback.ghostex.dev'
).replace(/\/+$/, '');
const FEEDBACK_RELAY_APP_KEY = 'gxfb_300d19442e7005ed9fdda519';
/** Five screenshots of 5 MB on a slow mobile uplink need minutes. */
const FEEDBACK_RELAY_TIMEOUT_MS = 170_000;

export interface FeedbackClient {
  app: 'mobile';
  version: string;
  os: string;
}

/** The phone as the relay's `client`: the running release (an update's, when one applied) and
 * `iOS 18.1` / `Android 15 (API 35)`. */
export function feedbackClient(): FeedbackClient {
  const version = (runningAppVersion() ?? '').replace(/[^0-9A-Za-z.+_-]/g, '').slice(0, 64);
  const release =
    Platform.OS === 'android'
      ? `Android ${String((Platform.constants as { Release?: string }).Release ?? '')} (API ${Platform.Version})`
      : `${Platform.OS === 'ios' ? 'iOS' : Platform.OS} ${String(Platform.Version)}`;
  const os = release
    .replace(/[^0-9A-Za-z .,()/+_-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
  return { app: 'mobile', version: version || 'unknown', os: os || Platform.OS };
}

/** The line the relay writes under the issue, so the Review step can show it. */
export function feedbackFooter(client: FeedbackClient): string {
  return `Sent from Ghostex feedback · Mobile ${client.version} · ${client.os}`;
}

export interface FeedbackRequest {
  title: string;
  body: string;
  images: { name: string; contentType: string; dataBase64: string }[];
  client: FeedbackClient;
  collectedByAgent: boolean;
  /**
   * The sender's GitHub username. The relay keeps the mention of a first line that is exactly
   * `Reported by @<reporter>` so GitHub notifies them, and neutralizes every other one (CDXC:Feedback
   * 2026-10-16 DECISION in server/src/feedback/relay.rs). An older relay ignores the field.
   */
  reporter: string;
}

/** The relay request for a reviewed issue sent by GitHub user `reporter`. */
export function feedbackRequest(
  title: string,
  body: string,
  images: FeedbackImage[],
  reporter: string,
): FeedbackRequest {
  return {
    title: title.trim(),
    body: body.trim(),
    images: images.map((image) => ({
      name: image.name,
      contentType: image.contentType,
      dataBase64: image.dataBase64,
    })),
    client: feedbackClient(),
    collectedByAgent: false,
    reporter,
  };
}

export type FiledIssue = { issueNumber: number; issueUrl: string };

/** What a report waits for: a free place today (everybody's, or this network's), the minute between two, the service. */
export type RelayHold = 'day' | 'ownDay' | 'minute' | 'service';

/** Whether the same post may go out again, as `Again` in server/src/feedback/relay.rs. */
export type RelayAgain =
  | { kind: 'never' }
  /** Nothing was posted. */
  | { kind: 'after'; seconds: number; hold: RelayHold }
  /** The answer got lost: it may have been posted. */
  | { kind: 'unsure' };

/** A post that did not go through; its message is one the user can read. */
export class RelayFailure extends Error {
  readonly again: RelayAgain;

  constructor(message: string, again: RelayAgain) {
    super(message);
    this.again = again;
  }
}

const OFFLINE_RETRY_SECONDS = 5 * 60;
const SERVICE_RETRY_SECONDS = 15 * 60;
const FEEDBACK_RELAY_HEALTH_TIMEOUT_MS = 15_000;

/**
 * What the relay can do. Asked before each post: a phone can't tell whether a failed post reached the relay, but when
 * this fails, nothing was posted.
 */
async function relayFeatures(): Promise<unknown[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FEEDBACK_RELAY_HEALTH_TIMEOUT_MS);
  try {
    const response = await fetch(`${FEEDBACK_RELAY_URL}/v1/health`, { signal: controller.signal });
    const answer = (await response.json()) as { features?: unknown };
    return Array.isArray(answer.features) ? answer.features : [];
  } catch (error) {
    throw unreachable(error, { kind: 'after', seconds: OFFLINE_RETRY_SECONDS, hold: 'service' });
  } finally {
    clearTimeout(timer);
  }
}

function unreachable(error: unknown, again: RelayAgain): RelayFailure {
  return new RelayFailure(
    `Could not reach the feedback service. Check your internet connection and try again. (${
      error instanceof Error ? error.message : String(error)
    })`,
    again,
  );
}

/**
 * Posts the issue and answers its number and URL, or throws a RelayFailure. `submissionId` stays the same for every
 * try of one report; `retry` says that an earlier try may have arrived, and then it goes only to a relay that posts an
 * id once. Screens send through feedbackOutbox.ts.
 */
export async function postFeedback(
  request: FeedbackRequest,
  submissionId: string,
  retry: boolean,
): Promise<FiledIssue> {
  const features = await relayFeatures();
  if (retry && !features.includes('submissionIds')) {
    throw new RelayFailure('', { kind: 'after', seconds: SERVICE_RETRY_SECONDS, hold: 'service' });
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FEEDBACK_RELAY_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(`${FEEDBACK_RELAY_URL}/v1/feedback`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Ghostex-App-Key': FEEDBACK_RELAY_APP_KEY,
      },
      body: JSON.stringify({ ...request, submissionId }),
      signal: controller.signal,
    });
  } catch (error) {
    throw unreachable(error, { kind: 'unsure' });
  } finally {
    clearTimeout(timer);
  }
  const answer: unknown = await response.json().catch(() => null);
  if (response.ok) {
    const record = (answer ?? {}) as { issueNumber?: unknown; issueUrl?: unknown };
    if (
      typeof record.issueNumber === 'number' &&
      typeof record.issueUrl === 'string' &&
      record.issueUrl.startsWith('https://')
    ) {
      return { issueNumber: record.issueNumber, issueUrl: record.issueUrl };
    }
    throw new RelayFailure('The feedback service did not say which issue it created.', { kind: 'unsure' });
  }
  const retryAfter = Number.parseInt(response.headers.get('Retry-After') ?? '', 10);
  const error = ((answer ?? {}) as { error?: RelayError }).error ?? {};
  const seconds = error.retryAfterSeconds ?? (Number.isFinite(retryAfter) ? retryAfter : undefined);
  throw new RelayFailure(
    relayErrorMessage(response.status, error, seconds),
    againAfterRefusal(response.status, error, seconds),
  );
}

/** `again_after_refusal` in server/src/feedback/relay.rs. */
function againAfterRefusal(status: number, error: RelayError, retryAfter?: number): RelayAgain {
  const later: RelayAgain = { kind: 'after', seconds: SERVICE_RETRY_SECONDS, hold: 'service' };
  if (status === 429 || error.code === 'rate_limited') {
    const hold = error.limit === 'daily_global' ? 'day' : error.limit === 'daily_ip' ? 'ownDay' : 'minute';
    return { kind: 'after', seconds: Math.max(retryAfter ?? 60, 1), hold };
  }
  if (error.code === 'not_configured') return later;
  if (error.code === 'github_error') {
    const github = error.githubStatus;
    if (github === 429 || /rate limit|abuse/i.test(error.githubMessage ?? '')) return later;
    return github !== undefined && github < 500 ? { kind: 'never' } : { kind: 'unsure' };
  }
  return status >= 500 ? { kind: 'unsure' } : { kind: 'never' };
}

interface RelayError {
  code?: string;
  message?: string;
  limit?: string;
  retryAfterSeconds?: number;
  githubStatus?: number;
  githubMessage?: string;
}

/** `relay_error_message` in server/src/feedback/relay.rs. */
function relayErrorMessage(status: number, error: RelayError, retryAfter?: number): string {
  const code = error.code ?? '';
  const relaySaid = (fallback: string) => `The feedback service refused the issue: ${error.message ?? fallback}`;
  if (status === 429 || code === 'rate_limited') {
    return rateLimitMessage(error.limit, error.retryAfterSeconds ?? retryAfter);
  }
  if (status === 401 || code === 'unauthorized') {
    return 'This version of Ghostex can no longer send feedback. Update Ghostex and try again.';
  }
  if (status === 413 || code === 'payload_too_large') return relaySaid('an image is larger than 5 MB.');
  if (status === 415 || code === 'unsupported_media_type') {
    return relaySaid('only PNG, JPEG and WebP images can be attached.');
  }
  if (status === 400 || code === 'invalid_json' || code === 'invalid_request' || code === 'invalid_image') {
    return relaySaid('the issue was not in the expected shape.');
  }
  if (status === 502 || code === 'github_error') return githubRefusalMessage(error);
  if (status === 503 || code === 'not_configured') {
    return 'The feedback service is not available yet. Please try again later.';
  }
  return `The feedback service had a problem (HTTP ${status}). Please try again.`;
}

/** `github_refusal_message` in server/src/feedback/relay.rs. */
function githubRefusalMessage(error: RelayError): string {
  const status = error.githubStatus;
  const said = error.githubMessage?.trim() || undefined;
  if (status !== undefined && said) return `GitHub did not accept the issue (HTTP ${status}): ${said}`;
  if (status !== undefined && status >= 500) {
    return `GitHub is having trouble right now (HTTP ${status}). Please try again in a few minutes.`;
  }
  if (status !== undefined) return `GitHub did not accept the issue (HTTP ${status}).`;
  return 'GitHub did not accept the issue just now. Please try again in a moment.';
}

/** `rate_limit_message` in server/src/feedback/relay.rs. */
function rateLimitMessage(limit?: string, retryAfter?: number): string {
  if (limit === 'daily_ip') {
    return "You've sent the daily maximum of feedback from this network. You can send more tomorrow.";
  }
  if (limit === 'daily_global') return "We've received a lot of feedback today. Please try again tomorrow.";
  if (retryAfter !== undefined) return `Too many feedback submissions. Try again in ${waitLabel(retryAfter)}.`;
  return 'Too many feedback submissions. Please try again in a minute.';
}

function waitLabel(seconds: number): string {
  if (seconds <= 120) return `${Math.max(seconds, 1)} s`;
  if (seconds < 3600) return `${Math.ceil(seconds / 60)} min`;
  return `${Math.ceil(seconds / 3600)} h`;
}
