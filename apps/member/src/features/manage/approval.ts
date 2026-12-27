import type { Action, ApprovalToken, EventId } from '@comandes/domain';

import { createQuestion } from '../bar/acting-gate.ts';

interface ApprovalTarget {
  readonly action: Action;
  readonly eventId?: EventId;
  readonly targetId?: string;
}

/** One prompt per presenter. A late PIN response must never answer a new request after cancellation. */
export function createApprovalPrompt() {
  const prompt = createQuestion<ApprovalTarget, ApprovalToken>();
  return {
    ask: prompt.ask,
    current: prompt.current,
    subscribe: prompt.subscribe,
    answer(id: number, approval?: ApprovalToken): boolean {
      if (prompt.current()?.id !== id) return false;
      prompt.settle(approval);
      return true;
    },
    cancel: () => {
      prompt.settle(undefined);
    },
  };
}

export type ApprovalPrompt = ReturnType<typeof createApprovalPrompt>;
