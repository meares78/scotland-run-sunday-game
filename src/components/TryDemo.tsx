"use client";

import { useFormStatus } from "react-dom";
import { tryDemo } from "@/lib/demoActions";

function Button({ className, label }: { className: string; label: string }) {
  const { pending } = useFormStatus();
  return <button className={className} disabled={pending}>{pending ? "Opening the demo…" : label}</button>;
}

/** Signs the visitor in as the demo golfer (replacing any sign-in they had) and opens Pine Hollow. */
export function TryDemo({ className, label = "Try the demo" }: { className: string; label?: string }) {
  return <form action={tryDemo}><Button className={className} label={label} /></form>;
}
