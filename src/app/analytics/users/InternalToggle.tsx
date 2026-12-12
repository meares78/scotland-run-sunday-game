"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { setInternal } from "../manage/actions";

/** Leave someone (you, a tester) out of every report. */
export function InternalToggle({ userKey, internal }: { userKey: string; internal: boolean }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <button disabled={pending} className="mt-3 rounded-lg border border-line px-3 py-1.5 text-sm font-semibold"
      onClick={() => start(async () => { await setInternal(userKey, !internal); router.refresh(); })}>
      {pending ? "Saving…" : internal ? "Include in reports again" : "Leave out of reports (internal / tester)"}
    </button>
  );
}
