import { initials } from "@/lib/format";

export function Avatar({ p, size = 40 }: { p: { first_name?: string | null; last_name?: string | null; email?: string | null }; size?: number }) {
  return (
    <span
      aria-hidden
      style={{ width: size, height: size, fontSize: size * 0.38 }}
      className="inline-flex shrink-0 items-center justify-center rounded-full bg-forest-100 font-semibold text-forest-800 ring-2 ring-paper"
    >
      {initials(p.first_name, p.last_name, p.email)}
    </span>
  );
}
