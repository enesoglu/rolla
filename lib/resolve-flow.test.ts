import { describe, expect, it, vi } from "vitest";

import {
  createResolveFlow,
  type AddAnswerBody,
  type Confirmation,
  type ResolveFlowState,
} from "./resolve-flow";
import type { SubmitResolveResult } from "./submit-resolve";

const PULLED: SubmitResolveResult = {
  ok: true,
  response: { status: "resolved", closedReportIds: [1, 2, 3] },
};

type PullConfirmation = Extract<Confirmation, { kind: "pull" }>;

const pull = (closeCount = 3, target: PullConfirmation["target"] = "quarantined"): Confirmation => ({
  kind: "pull",
  target,
  closeCount,
});

const addAnswer = (source: AddAnswerBody = { source: "typed" }, text = "Çekiç"): Confirmation => ({
  kind: "add-answer",
  source,
  text,
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function setup(submitImpl?: (action: string, body: unknown) => Promise<SubmitResolveResult>) {
  const submit = vi.fn(submitImpl ?? (async () => PULLED));
  const onAnswered = vi.fn();
  const states: ResolveFlowState[] = [];
  const flow = createResolveFlow({ submit, onAnswered }, (state) => states.push(state));
  return { flow, submit, onAnswered, states };
}

describe("createResolveFlow — asking", () => {
  it("sends nothing when asked to confirm: it only records what is to be confirmed", () => {
    const { flow, submit, states } = setup();

    flow.ask(pull(3, "retired"));

    expect(submit).not.toHaveBeenCalled();
    expect(flow.state).toEqual({ busy: false, confirming: pull(3, "retired"), lastResult: null });
    expect(states.at(-1)?.confirming).toEqual(pull(3, "retired"));
  });

  it("replaces an earlier question with the new one, still sending nothing", () => {
    const { flow, submit } = setup();

    flow.ask(pull(3, "quarantined"));
    flow.ask(pull(3, "retired"));

    expect(flow.state.confirming).toEqual(pull(3, "retired"));
    expect(submit).not.toHaveBeenCalled();
  });

  it("forgets the previous answer when a new question is asked", async () => {
    const { flow } = setup();
    await flow.run("reject");
    expect(flow.state.lastResult).not.toBeNull();

    flow.ask(pull());

    expect(flow.state.lastResult).toBeNull();
  });
});

describe("createResolveFlow — confirming", () => {
  it("sends the pull with the target and the confirmed count, once", async () => {
    const { flow, submit } = setup();
    flow.ask(pull(3, "retired"));

    await flow.confirm();

    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledWith("pull", { status: "retired", expectedCloseCount: 3 });
  });

  it("sends the number the moderator was shown, whatever it is", async () => {
    for (const count of [1, 2, 7]) {
      const { flow, submit } = setup();
      flow.ask(pull(count));

      await flow.confirm();

      expect(submit).toHaveBeenCalledWith("pull", { status: "quarantined", expectedCloseCount: count });
    }
  });

  it("clears the question once confirmed, and keeps what the server answered", async () => {
    const { flow, onAnswered } = setup();
    flow.ask(pull());

    await flow.confirm();

    expect(flow.state).toEqual({ busy: false, confirming: null, lastResult: PULLED });
    expect(onAnswered).toHaveBeenCalledWith(PULLED);
  });

  it("does nothing when there is nothing to confirm", async () => {
    const { flow, submit } = setup();

    await flow.confirm();

    expect(submit).not.toHaveBeenCalled();
  });

  it("sends once when Confirm is clicked twice, however quickly", async () => {
    const gate = deferred<SubmitResolveResult>();
    const { flow, submit } = setup(() => gate.promise);
    flow.ask(pull());

    const first = flow.confirm();
    const second = flow.confirm();
    const third = flow.confirm();
    gate.resolve(PULLED);
    await Promise.all([first, second, third]);

    expect(submit).toHaveBeenCalledTimes(1);
  });

  it("ignores a new question and a cancel while a request is in flight", async () => {
    const gate = deferred<SubmitResolveResult>();
    const { flow, submit } = setup(() => gate.promise);
    flow.ask(pull(3));
    const sending = flow.confirm();
    expect(flow.state.busy).toBe(true);

    flow.ask(pull(9, "retired"));
    flow.cancel();
    gate.resolve(PULLED);
    await sending;

    expect(submit).toHaveBeenCalledTimes(1);
    expect(flow.state.confirming).toBeNull();
  });

  it("keeps a failure as the last result, so the panel can say so, and can be asked again", async () => {
    const failure: SubmitResolveResult = { ok: false, reason: "network" };
    const { flow, onAnswered } = setup(async () => failure);
    flow.ask(pull());

    await flow.confirm();

    expect(flow.state).toEqual({ busy: false, confirming: null, lastResult: failure });
    expect(onAnswered).toHaveBeenCalledWith(failure);
    flow.ask(pull());
    expect(flow.state.confirming).not.toBeNull();
  });

  it("reports being busy while the request is out and not afterwards", async () => {
    const gate = deferred<SubmitResolveResult>();
    const { flow, states } = setup(() => gate.promise);
    flow.ask(pull());

    const sending = flow.confirm();
    expect(states.at(-1)).toMatchObject({ busy: true, confirming: null });
    gate.resolve(PULLED);
    await sending;

    expect(states.at(-1)).toMatchObject({ busy: false, confirming: null, lastResult: PULLED });
  });
});

describe("createResolveFlow — confirming an added answer", () => {
  it("sends nothing when asked, and remembers the text that was shown", () => {
    const { flow, submit } = setup();

    flow.ask(addAnswer({ source: "typed" }, "  exactly this  "));

    expect(submit).not.toHaveBeenCalled();
    expect(flow.state.confirming).toEqual(addAnswer({ source: "typed" }, "  exactly this  "));
  });

  it("sends the typed source once confirmed, and only the source", async () => {
    const { flow, submit } = setup();
    flow.ask(addAnswer({ source: "typed" }, "Çekiç"));

    await flow.confirm();

    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledWith("add-answer", { source: "typed" });
  });

  it("sends the rejected source once confirmed, and only the source", async () => {
    const { flow, submit } = setup();
    flow.ask(addAnswer({ source: "rejected", normalizedAnswer: "cekic" }, "Çekiç"));

    await flow.confirm();

    expect(submit).toHaveBeenCalledWith("add-answer", { source: "rejected", normalizedAnswer: "cekic" });
  });

  it("does not send the count check with an added answer: only a pull carries one", async () => {
    const { flow, submit } = setup();
    flow.ask(addAnswer());

    await flow.confirm();

    expect(JSON.stringify(submit.mock.calls[0][1])).not.toContain("expectedCloseCount");
  });

  it("sends once when Confirm is clicked twice", async () => {
    const gate = deferred<SubmitResolveResult>();
    const { flow, submit } = setup(() => gate.promise);
    flow.ask(addAnswer());

    const first = flow.confirm();
    const second = flow.confirm();
    gate.resolve(PULLED);
    await Promise.all([first, second]);

    expect(submit).toHaveBeenCalledTimes(1);
  });

  it("lets a pull and an added answer replace each other while they wait, sending nothing", () => {
    const { flow, submit } = setup();

    flow.ask(pull());
    flow.ask(addAnswer());
    expect(flow.state.confirming?.kind).toBe("add-answer");
    flow.ask(pull());
    expect(flow.state.confirming?.kind).toBe("pull");

    expect(submit).not.toHaveBeenCalled();
  });
});

describe("createResolveFlow — running at once", () => {
  it("sends the action straight away, with no confirmation", async () => {
    const { flow, submit } = setup();

    await flow.run("reject");

    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledWith("reject", {});
  });

  it("sends the body it is given", async () => {
    const { flow, submit } = setup();

    await flow.run("add-answer", { source: "typed" });

    expect(submit).toHaveBeenCalledWith("add-answer", { source: "typed" });
  });

  it("closes a question that was waiting for confirmation, sending nothing for it", async () => {
    const { flow, submit } = setup();
    flow.ask(pull());

    await flow.run("reject");

    expect(flow.state.confirming).toBeNull();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledWith("reject", {});
  });

  it("sends once when clicked twice while the first request is out", async () => {
    const gate = deferred<SubmitResolveResult>();
    const { flow, submit } = setup(() => gate.promise);

    const first = flow.run("reject");
    const second = flow.run("reject");
    gate.resolve(PULLED);
    await Promise.all([first, second]);

    expect(submit).toHaveBeenCalledTimes(1);
  });
});

describe("createResolveFlow — cancelling", () => {
  it("clears the question and sends nothing", () => {
    const { flow, submit, states } = setup();
    flow.ask(pull());

    flow.cancel();

    expect(flow.state.confirming).toBeNull();
    expect(states.at(-1)?.confirming).toBeNull();
    expect(submit).not.toHaveBeenCalled();
  });

  it("does nothing, and tells nobody, when there is nothing to cancel", () => {
    const { flow, states } = setup();

    flow.cancel();

    expect(states).toEqual([]);
  });

  it("leaves nothing to confirm afterwards", async () => {
    const { flow, submit } = setup();
    flow.ask(pull());
    flow.cancel();

    await flow.confirm();

    expect(submit).not.toHaveBeenCalled();
  });
});
