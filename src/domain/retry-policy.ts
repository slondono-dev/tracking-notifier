export interface RetryPolicy {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

// Given how many delivery attempts already failed, returns how long to wait before
export function nextRetryDelayMs(failedAttempts: number, policy: RetryPolicy): number | null {
  if (failedAttempts >= policy.maxAttempts) {
    return null;
  }
  const delayMs = policy.baseDelayMs * 2 ** (failedAttempts - 1);
  return Math.min(delayMs, policy.maxDelayMs);
}