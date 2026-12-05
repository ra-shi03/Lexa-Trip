/**
 * kind: 'retry'     → nothing was accepted by the provider; safe to try again
 *       'permanent' → trying again would fail the same way
 *       'unknown'   → the provider may have accepted it; never resent automatically (no double messages)
 */
export class SendError extends Error {
  constructor(message, kind = 'retry') {
    super(message);
    this.kind = kind;
  }
}
