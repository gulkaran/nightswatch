interface PendingCodeWait {
  runId: string;
  resolve: (code: string | null) => void;
  cleanup: () => void;
}

/**
 * In-memory handoff between `POST /api/applications/:id/submit-code` (or a paired Linq reply)
 * and an active Submit Runner or Browser Agent run waiting on a security code.
 */
export class VerificationCodeBroker {
  private readonly pending = new Map<string, PendingCodeWait>();

  waitForCode(applicationId: string, runId: string, signal: AbortSignal): Promise<string | null> {
    if (signal.aborted) {
      return Promise.resolve(null);
    }

    const existing = this.pending.get(applicationId);
    if (existing) {
      this.pending.delete(applicationId);
      existing.cleanup();
      existing.resolve(null);
    }

    return new Promise<string | null>((resolve) => {
      const onAbort = () => {
        if (this.pending.get(applicationId) === entry) {
          this.pending.delete(applicationId);
        }
        resolve(null);
      };
      const entry: PendingCodeWait = {
        runId,
        resolve,
        cleanup: () => {
          signal.removeEventListener("abort", onAbort);
        },
      };
      this.pending.set(applicationId, entry);
      signal.addEventListener("abort", onAbort, { once: true });
    });
  }

  hasPending(): boolean {
    return this.pending.size > 0;
  }

  pendingApplicationIds(): string[] {
    return [...this.pending.keys()];
  }

  submitCode(applicationId: string, code: string): boolean {
    const trimmed = code.trim();
    if (!trimmed) {
      return false;
    }
    const entry = this.pending.get(applicationId);
    if (!entry) {
      return false;
    }
    this.pending.delete(applicationId);
    entry.cleanup();
    entry.resolve(trimmed);
    return true;
  }

  submitLatestCode(code: string): string | null {
    const latestId = [...this.pending.keys()].at(-1);
    if (!latestId) {
      return null;
    }
    return this.submitCode(latestId, code) ? latestId : null;
  }
}
