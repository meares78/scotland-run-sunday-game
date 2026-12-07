import { redirect } from "next/navigation";

/** True when the database rejected the request because the sign-in has expired. */
export const isExpiredSession = (e: { code?: string; message?: string } | null | undefined) =>
  Boolean(e && (e.code === "PGRST303" || e.code === "PGRST301" || /jwt expired/i.test(e.message ?? "")));

/** Throw a database error, but send an expired sign-in to the sign-in page instead of an error screen. */
export function dbFail(e: { code?: string; message?: string }): never {
  if (isExpiredSession(e)) redirect("/auth/expired");
  throw e;
}
