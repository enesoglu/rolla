"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { resolveMessage, type ResolveMessage } from "../../../../lib/resolve-messages";
import { createSingleFlight } from "../../../../lib/single-flight";
import { submitResolve, type ResolveAction } from "../../../../lib/submit-resolve";
import { TOUCH_TARGET_CLASS } from "../../../play/touch-target";

const BUTTON_CLASS = `${TOUCH_TARGET_CLASS} inline-flex items-center rounded-md border px-md text-sm aria-disabled:opacity-50`;

/**
 * The buttons that resolve one pending report. A click while a request is in
 * flight is ignored: the lock is synchronous (React state can lag behind two
 * quick clicks) and `aria-disabled` only mirrors it — native `disabled` would
 * swallow mousedown. Ignoring a click is a convenience; the server would
 * resolve the report once anyway.
 */
export function ReportActions({ reportId }: { reportId: number }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [flight] = useState(() => createSingleFlight(setPending));
  const [message, setMessage] = useState<ResolveMessage | null>(null);

  function resolve(action: ResolveAction, body: unknown = {}) {
    return flight.run(async () => {
      const result = await submitResolve(reportId, action, body);
      setMessage(resolveMessage(result));
      // Whatever the server answered, it now knows better than this page does.
      if (result.ok) router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-sm border-t border-border pt-sm">
      <div className="flex flex-wrap gap-sm">
        <button
          type="button"
          aria-disabled={pending}
          onClick={() => resolve("reject")}
          className={`${BUTTON_CLASS} border-danger text-danger`}
        >
          Reddet
        </button>
      </div>

      {message ? (
        <p role="status" className={`text-sm ${message.kind === "error" ? "text-danger" : ""}`}>
          {message.text}
        </p>
      ) : null}
    </div>
  );
}
