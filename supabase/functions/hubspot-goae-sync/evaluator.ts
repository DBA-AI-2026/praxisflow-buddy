export const MAX_ATTEMPTS = 12;
export const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const STUCK_IN_ARBEIT_MS = 5 * 60 * 1000;
export const STUCK_RETRY_DELAY_MS = 15 * 60 * 1000;
export const THROTTLE_WINDOW_60M_MS = 60 * 60 * 1000;
export const THROTTLE_WINDOW_24H_MS = 24 * 60 * 60 * 1000;
export const THROTTLE_LIMIT_60M = 4;
export const THROTTLE_LIMIT_24H = 18;
export const MAX_CALLS_PER_RUN = 3;
export const RUN_TIME_BUDGET_MS = 60 * 1000;
export const CAPTURE_LEAD_TIMEOUT_MS = 45 * 1000;

export type SyncLogStatus =
  | "vorgemerkt"
  | "in_arbeit"
  | "gesendet"
  | "wartet"
  | "abgelehnt"
  | "uebersprungen"
  | "dublette"
  | "aufgegeben";

export interface ThrottleCheckResult {
  allowed: boolean;
  count60m: number;
  count24h: number;
  nextAvailableAt: string | null;
}

export function evaluateThrottle(callTimestampsIso: string[], nowMs: number): ThrottleCheckResult {
  const cutoff24h = nowMs - THROTTLE_WINDOW_24H_MS;
  const cutoff60m = nowMs - THROTTLE_WINDOW_60M_MS;

  const calls24h = callTimestampsIso
    .map((ts) => Date.parse(ts))
    .filter((ms) => Number.isFinite(ms) && ms > cutoff24h)
    .sort((a, b) => a - b);

  const calls60m = calls24h.filter((ms) => ms > cutoff60m);

  let nextMs: number | null = null;
  if (calls60m.length >= THROTTLE_LIMIT_60M) {
    const oldestBlocking60m = calls60m[calls60m.length - THROTTLE_LIMIT_60M];
    if (oldestBlocking60m !== undefined) {
      nextMs = oldestBlocking60m + THROTTLE_WINDOW_60M_MS;
    }
  }
  if (calls24h.length >= THROTTLE_LIMIT_24H) {
    const oldestBlocking24h = calls24h[calls24h.length - THROTTLE_LIMIT_24H];
    if (oldestBlocking24h !== undefined) {
      const candidate24h = oldestBlocking24h + THROTTLE_WINDOW_24H_MS;
      nextMs = nextMs === null ? candidate24h : Math.max(nextMs, candidate24h);
    }
  }

  return {
    allowed: nextMs === null,
    count60m: calls60m.length,
    count24h: calls24h.length,
    nextAvailableAt: nextMs !== null ? new Date(nextMs).toISOString() : null,
  };
}

export function isExpiredForRetry(nextAttempts: number, createdAtIso: string, nowMs: number): boolean {
  if (nextAttempts >= MAX_ATTEMPTS) return true;
  const createdMs = Date.parse(createdAtIso);
  if (Number.isFinite(createdMs) && nowMs - createdMs >= MAX_AGE_MS) {
    return true;
  }
  return false;
}

export interface CaptureLeadCallOutcome {
  httpStatus: number | null;
  bodyText: string;
  bodyJson: Record<string, unknown> | null;
  networkOrTimeoutError: string | null;
}

export interface EvaluatedRowUpdate {
  status: SyncLogStatus;
  attempts: number;
  next_attempt_at: string | null;
  last_http_status: number | null;
  last_error: string | null;
  hfx_customer_number?: string | null;
  sent_at?: string | null;
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function evaluateCaptureLeadResponse(
  outcome: CaptureLeadCallOutcome,
  currentAttempts: number,
  createdAtIso: string,
  nowMs: number,
): EvaluatedRowUpdate {
  const nowIso = new Date(nowMs).toISOString();
  const { httpStatus, bodyText, bodyJson, networkOrTimeoutError } = outcome;

  // Regel 1: HTTP 200, success === true und duplicate === true (gilt auch ohne HFX-Nummer)
  if (httpStatus === 200 && bodyJson?.success === true && bodyJson?.duplicate === true) {
    return {
      status: "gesendet",
      attempts: currentAttempts + 1,
      next_attempt_at: null,
      last_http_status: 200,
      last_error: "Lead existierte bereits",
      hfx_customer_number: nonEmptyString(bodyJson.hfx_customer_number),
      sent_at: nowIso,
    };
  }

  // Regel 2: HTTP 200, success === true und hfx_customer_number nicht leer
  const hfxNumber = nonEmptyString(bodyJson?.hfx_customer_number);
  if (httpStatus === 200 && bodyJson?.success === true && hfxNumber !== null) {
    return {
      status: "gesendet",
      attempts: currentAttempts + 1,
      next_attempt_at: null,
      last_http_status: 200,
      last_error: null,
      hfx_customer_number: hfxNumber,
      sent_at: nowIso,
    };
  }

  // Regel 3: HTTP 200, success === true, aber weder duplicate noch hfx_customer_number -> stille IP-Grenze
  if (httpStatus === 200 && bodyJson?.success === true) {
    const nextAttempts = currentAttempts + 1;
    const expired = isExpiredForRetry(nextAttempts, createdAtIso, nowMs);
    return {
      status: expired ? "aufgegeben" : "wartet",
      attempts: nextAttempts,
      next_attempt_at: expired ? null : new Date(nowMs + 60 * 60 * 1000).toISOString(),
      last_http_status: 200,
      last_error: "IP-Grenze capture-lead vermutet",
    };
  }

  // Regel 4: HTTP 429, 5xx, Zeitüberschreitung, Netzwerkfehler
  if (
    networkOrTimeoutError !== null ||
    httpStatus === 429 ||
    (httpStatus !== null && httpStatus >= 500)
  ) {
    const nextAttempts = currentAttempts + 1;
    const expired = isExpiredForRetry(nextAttempts, createdAtIso, nowMs);
    const backoffMinutes = Math.min(60, Math.pow(2, nextAttempts));
    const errorMsg = networkOrTimeoutError
      ? networkOrTimeoutError.slice(0, 500)
      : `HTTP ${httpStatus}: ${bodyText}`.slice(0, 500);
    return {
      status: expired ? "aufgegeben" : "wartet",
      attempts: nextAttempts,
      next_attempt_at: expired ? null : new Date(nowMs + backoffMinutes * 60 * 1000).toISOString(),
      last_http_status: httpStatus,
      last_error: errorMsg,
    };
  }

  // Regel 5: Jede andere Antwort (übrige 4xx, success !== true) -> abgelehnt, nicht automatisch wiederholen
  return {
    status: "abgelehnt",
    attempts: currentAttempts + 1,
    next_attempt_at: null,
    last_http_status: httpStatus,
    last_error: (bodyText || `HTTP ${httpStatus ?? "unbekannt"}`).slice(0, 500),
  };
}