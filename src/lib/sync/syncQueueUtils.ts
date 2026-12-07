export interface QueuedSyncItem {
  id: string
  payload: Record<string, any>
  queuedAt: number
}

const EPHEMERAL_DECISION_ACTIONS = new Set(['approve_proposal', 'reject_proposal'])

/**
 * Merges remaining un-flushed items from a completed flush pass with any new
 * operations appended concurrently to the queue while the flush awaited I/O.
 */
export function mergeRemainingQueueOps<T extends { id: string }>(
  remaining: T[],
  currentQueue: T[],
  processedIds: ReadonlySet<string>
): T[] {
  const merged = [...remaining]
  const seen = new Set(remaining.map((op) => op.id))
  for (const op of currentQueue) {
    if (!processedIds.has(op.id) && !seen.has(op.id)) {
      merged.push(op)
      seen.add(op.id)
    }
  }
  return merged
}

/**
 * Determines whether a failed interactive DB-first mutation should be retained
 * in the offline retry queue after receiving an error outcome.
 */
export function shouldEnqueueFailedSyncOp(
  action: unknown,
  outcome: { ok: boolean; rejected?: boolean; retryable?: boolean }
): boolean {
  if (outcome.ok || outcome.rejected || !outcome.retryable) {
    return false
  }
  const normalized = typeof action === 'string' ? action.trim() : ''
  return !EPHEMERAL_DECISION_ACTIONS.has(normalized)
}
