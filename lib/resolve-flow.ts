/**
 * The moderator's resolve flow for one report: run an action at once, or ask
 * for confirmation first and send only when it is given.
 *
 * Kept out of the component (which uses hooks and cannot be run in a plain test)
 * the way lib/finish-flow.ts is: the state changes and the requests live here,
 * and what is sent and when is decided in one place.
 *
 *  - `run` sends at once. It is for the action that does not need asking (Reject).
 *  - `ask` sends NOTHING. It only records what is to be confirmed, so the panel
 *    can say exactly what will happen.
 *  - `confirm` sends what was asked and clears the question. It clears it BEFORE
 *    the request goes out, so a second click on "Confirm" finds nothing to send.
 *  - `cancel` clears the question and sends nothing.
 *  - While a request is in flight every call is ignored (single flight): the lock
 *    is synchronous, React state can lag behind two quick clicks. Ignoring is a
 *    convenience; the server resolves a report once anyway.
 */
import type { PullTarget } from "./resolve-report";
import { createSingleFlight } from "./single-flight";
import type { ResolveAction, SubmitResolveResult } from "./submit-resolve";

/** Where the answer to add comes from: the body of the add-answer request. */
export type AddAnswerBody = { source: "typed" } | { source: "rejected"; normalizedAnswer: string };

/** What the moderator is being asked to confirm. */
export type Confirmation =
  | {
      kind: "pull";
      target: PullTarget;
      /**
       * How many pending reports the moderator was told would close. It is sent
       * with the request, so the server can refuse when the number has changed.
       */
      closeCount: number;
    }
  | {
      kind: "add-answer";
      source: AddAnswerBody;
      /**
       * The text the moderator was shown: what will be written to the accepted
       * answers. Only for showing: the request carries the source, and the server
       * derives the stored text from it.
       */
      text: string;
    };

export type ResolveFlowState = {
  /** A request is in flight. */
  busy: boolean;
  /** Waiting for the moderator to confirm or cancel; null when nothing is. */
  confirming: Confirmation | null;
  /** What the last request came back with; null before any, or after a new one starts. */
  lastResult: SubmitResolveResult | null;
};

export type ResolveFlowActions = {
  submit: (action: ResolveAction, body: unknown) => Promise<SubmitResolveResult>;
  /** Told about every answer that came back, e.g. to reload the page. */
  onAnswered?: (result: SubmitResolveResult) => void;
};

export type ResolveFlow = {
  readonly state: ResolveFlowState;
  run(action: ResolveAction, body?: unknown): Promise<void>;
  ask(confirmation: Confirmation): void;
  confirm(): Promise<void>;
  cancel(): void;
};

/** The request that confirming a confirmation sends. */
function requestFor(confirmation: Confirmation): { action: ResolveAction; body: unknown } {
  switch (confirmation.kind) {
    case "pull":
      return {
        action: "pull",
        body: { status: confirmation.target, expectedCloseCount: confirmation.closeCount },
      };
    case "add-answer":
      return { action: "add-answer", body: confirmation.source };
  }
}

export function createResolveFlow(
  actions: ResolveFlowActions,
  onStateChange?: (state: ResolveFlowState) => void,
): ResolveFlow {
  let confirming: Confirmation | null = null;
  let lastResult: SubmitResolveResult | null = null;

  const snapshot = (): ResolveFlowState => ({ busy: flight.busy, confirming, lastResult });
  const flight = createSingleFlight(() => onStateChange?.(snapshot()));

  function send(action: ResolveAction, body: unknown): Promise<void> {
    return flight.run(async () => {
      const result = await actions.submit(action, body);
      lastResult = result;
      actions.onAnswered?.(result);
    });
  }

  return {
    get state() {
      return snapshot();
    },

    async run(action, body = {}) {
      if (flight.busy) return;
      confirming = null;
      lastResult = null;
      await send(action, body);
    },

    ask(confirmation) {
      if (flight.busy) return;
      confirming = confirmation;
      lastResult = null;
      onStateChange?.(snapshot());
    },

    async confirm() {
      if (flight.busy || confirming === null) return;
      const { action, body } = requestFor(confirming);
      confirming = null;
      lastResult = null;
      await send(action, body);
    },

    cancel() {
      if (confirming === null) return;
      confirming = null;
      onStateChange?.(snapshot());
    },
  };
}
