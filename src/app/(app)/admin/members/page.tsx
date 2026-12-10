import Link from "next/link";
import { notFound } from "next/navigation";
import { getViewer } from "@/lib/data";
import { dbFail } from "@/lib/dbError";
import { ImportRoster } from "./ImportRoster";
import { JoinMode } from "./JoinMode";
import { JoinRequests, type JoinRequestView } from "./JoinRequests";

export const metadata = { title: "Member list" };

export default async function MemberListPage() {
  const { supabase, isAdmin, club } = await getViewer();
  if (!isAdmin) notFound();
  const [{ data: cfg }, { count: listed }, { data: last }, { data: golfers, error }, { data: requests }] = await Promise.all([
    supabase.from("clubs").select("join_mode").eq("id", club.id).single(),
    supabase.from("club_roster").select("id", { count: "exact", head: true }).eq("club_id", club.id),
    supabase.from("club_roster").select("imported_at").eq("club_id", club.id).order("imported_at", { ascending: false }).limit(1),
    supabase.from("profiles").select("id, first_name, last_name, email, club_members!club_members_user_id_fkey!inner ( club_id )").eq("club_members.club_id", club.id).order("last_name"),
    supabase.from("join_requests").select("id, created_at, user_id, profiles!join_requests_user_id_fkey ( first_name, last_name, email, phone )").eq("club_id", club.id).eq("status", "pending").order("created_at"),
  ]);
  if (error) dbFail(error);
  // who in the app isn't on the list (by email), and roster hints for each join request
  const emails = (golfers ?? []).map((g) => g.email.toLowerCase());
  const { data: onList } = listed ? await supabase.from("club_roster").select("email").eq("club_id", club.id).in("email", emails) : { data: [] };
  const listedEmails = new Set((onList ?? []).map((r) => r.email));
  const notOnList = listed ? (golfers ?? []).filter((g) => !listedEmails.has(g.email.toLowerCase())) : [];
  const reqs = await withHints(supabase, club.id, (requests ?? []) as unknown as RawRequest[]);
  const when = last?.[0]?.imported_at ? new Date(last[0].imported_at).toLocaleDateString("en-US", { timeZone: club.timeZone, month: "short", day: "numeric", year: "numeric" }) : null;

  return (
    <div className="space-y-4">
      <Link href="/admin" className="text-sm font-semibold text-forest-700">← Admin</Link>
      <header>
        <p className="eyebrow">Administration</p>
        <h1 className="font-display text-3xl text-forest-900">Member list</h1>
        <p className="text-sm text-slate">Who can join {club.name} in the app. Upload the club&apos;s roster export; with members-only sign-up, anyone not on it sends you a request.</p>
      </header>
      {reqs.length > 0 && <JoinRequests requests={reqs} />}
      <JoinMode mode={(cfg?.join_mode ?? "open") as "open" | "list"} hasList={Boolean(listed)} />
      <section className="card space-y-1 p-4 text-sm">
        <h2 className="font-semibold text-forest-900">The list</h2>
        <p>{listed ? <><b>{listed.toLocaleString()}</b> people{when ? `, imported ${when}` : ""}.</> : "No list yet."}</p>
        <p className="text-slate">Only admins can see it. Uploading a new export replaces it; nobody is removed from the club.</p>
      </section>
      <ImportRoster clubName={club.name} appEmails={emails} />
      {notOnList.length > 0 && (
        <section className="card space-y-2 p-4 text-sm">
          <h2 className="font-semibold text-forest-900">In the app but not on the list ({notOnList.length})</h2>
          <p className="text-slate">They keep their access. Often it&apos;s a different email than the club has; tap a name to check or change it.</p>
          <ul className="divide-y divide-line">
            {notOnList.map((g) => (
              <li key={g.id}><Link href={`/admin/golfers/${g.id}`} className="flex min-h-11 items-center justify-between gap-2">
                <span className="min-w-0"><span className="block font-semibold">{g.last_name}, {g.first_name}</span><span className="block truncate text-xs text-slate">{g.email}</span></span>
                <span aria-hidden className="text-slate">›</span>
              </Link></li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

type RawRequest = { id: string; created_at: string; user_id: string; profiles: { first_name: string; last_name: string; email: string; phone: string | null } | null };

/** For each request: a likely match on the member list (same phone, or same last name). */
async function withHints(supabase: Awaited<ReturnType<typeof getViewer>>["supabase"], clubId: string, rs: RawRequest[]): Promise<JoinRequestView[]> {
  return Promise.all(rs.map(async (r) => {
    const p = r.profiles;
    const phone = (p?.phone ?? "").replace(/\D/g, "").slice(-10);
    let hint: string | null = null;
    if (phone.length === 10) {
      const { data } = await supabase.from("club_roster").select("first_name, last_name, email").eq("club_id", clubId).eq("phone", phone).limit(3);
      if (data?.length) hint = `Same phone as ${data.map((d) => `${d.first_name} ${d.last_name}${d.email ? ` (${d.email})` : ""}`).join(", ")}`;
    }
    if (!hint && p?.last_name) {
      const { data } = await supabase.from("club_roster").select("first_name, last_name, email").eq("club_id", clubId).ilike("last_name", p.last_name).limit(4);
      if (data?.length) hint = `On the list with that last name: ${data.map((d) => `${d.first_name} ${d.last_name}${d.email ? ` (${d.email})` : ""}`).join(", ")}`;
    }
    return { id: r.id, name: `${p?.first_name ?? ""} ${p?.last_name ?? ""}`.trim() || "(no name)", email: p?.email ?? "", phone: p?.phone ?? null, created: r.created_at, hint };
  }));
}
