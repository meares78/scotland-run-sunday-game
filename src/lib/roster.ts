/**
 * Reading a club's member roster export (CSV). Works with any export that has a header row naming an email column
 * and either first/last name columns or one name column; a phone column is optional. Report titles and blank lines
 * above the header are skipped.
 */
export interface RosterRow { first: string; last: string; email: string; phone: string; flag?: string }

/** Split CSV text into rows, honouring quotes ("Browne, Sr"). */
export function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const tidyName = (s: string) => s.replace(/<[^>]*>/g, "").replace(/_/g, " ").replace(/\s+/g, " ").trim();
const FREE_MAIL = /@(gmail|yahoo|aol|hotmail|outlook|icloud|me|mac|comcast|verizon|msn|live|att|sbcglobal|protonmail|pm)\./i;

/** Rows that look like staff or system accounts rather than members (the admin can change any of them). */
export function staffFlag(r: RosterRow, clubWords: string[] = []): string | undefined {
  const all = `${r.first} ${r.last} ${r.email}`.toLowerCase();
  if (/\b(support|golf ?shop|pro ?shop|foretees|front desk|office)\b/.test(all) || /^(golfshop|proshop|support|info|admin|office)@/.test(r.email)) return "Shop or system account";
  const domain = r.email.split("@")[1] ?? "";
  if (domain && !FREE_MAIL.test(r.email) && (/golf/.test(domain) || clubWords.some((w) => w.length >= 4 && domain.replace(/[^a-z]/g, "").includes(w)))) {
    return "Club or golf-company email";
  }
  return undefined;
}

export function parseRoster(text: string, clubName = ""): { rows: RosterRow[]; error?: string } {
  const table = csvRows(text.replace(/^﻿/, ""));
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");
  const head = table.findIndex((r) => r.some((c) => /^e?mail/.test(norm(c)) || norm(c).startsWith("emailaddress")));
  if (head < 0) return { rows: [], error: "Couldn't find an email column. The file needs a header row with Email in it." };
  const h = table[head].map(norm);
  const col = (...names: RegExp[]) => h.findIndex((x) => names.some((n) => n.test(x)));
  const iEmail = col(/^emailaddress1?$/, /^email1?$/, /^e?mail/);
  const iFirst = col(/^firstname$/, /^first$/, /^givenname$/);
  const iLast = col(/^lastname$/, /^last$/, /^surname$/, /^familyname$/);
  const iName = col(/^name$/, /^fullname$/, /^membername$/);
  const iPhone = col(/^phone1?$/, /^mobile/, /^cell/, /^phonenumber/, /^phone/);
  if (iFirst < 0 && iLast < 0 && iName < 0) return { rows: [], error: "Couldn't find name columns (First Name / Last Name, or Name)." };
  const words = clubName.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  const clubWord = words.join("");   // "scotlandrun"
  const rows: RosterRow[] = [];
  for (const r of table.slice(head + 1)) {
    const get = (i: number) => (i >= 0 ? (r[i] ?? "").trim() : "");
    let first = tidyName(get(iFirst)), last = tidyName(get(iLast));
    if (iName >= 0 && !first && !last) {
      const n = tidyName(get(iName));
      if (n.includes(",")) [last, first] = n.split(",").map((x) => x.trim());
      else { const p = n.split(" "); last = p.pop() ?? ""; first = p.join(" "); }
    }
    const email = get(iEmail).toLowerCase();
    const phone = get(iPhone).replace(/\D/g, "").slice(-10);
    if (!first && !last && !email) continue;
    const row: RosterRow = { first, last, email: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? email : "", phone: phone.length === 10 ? phone : "" };
    row.flag = staffFlag(row, [clubWord, ...words]);
    rows.push(row);
  }
  if (!rows.length) return { rows, error: "No people found under the header row." };
  return { rows };
}
