-- Tidy what golfers type, on every save (and once for everyone already signed up). Same rules as
-- src/lib/normalize.ts: names are re-cased only when typed ALL CAPS or all lowercase (mixed case like
-- McNulty or DiLullo is kept as typed); US phones become (555) 555-1234; Venmo loses its @; GHIN digits only.

create or replace function private.tidy_word(w text) returns text
language plpgsql immutable set search_path = '' as $$
declare l text := lower(w); parts text[]; seps text[]; i int; out text := '';
begin
  if l = '' then return w; end if;
  if l in ('jr', 'jr.') then return 'Jr.'; end if;
  if l in ('sr', 'sr.') then return 'Sr.'; end if;
  if l in ('ii', 'iii', 'iv', 'v') then return upper(l); end if;
  if l ~ '[-'']' then                                    -- Smith-Jones, O'Brien, D'Angelo
    parts := regexp_split_to_array(l, '[-'']');
    seps := array(select m[1] from regexp_matches(l, '([-''])', 'g') m);
    for i in 1 .. array_length(parts, 1) loop
      out := out || case when parts[i] = '' then '' else private.tidy_word(parts[i]) end || coalesce(seps[i], '');
    end loop;
    return out;
  end if;
  if l ~ '^mc[a-z]{2,}$' then return 'Mc' || upper(substr(l, 3, 1)) || substr(l, 4); end if;
  return upper(left(l, 1)) || substr(l, 2);
end $$;

create or replace function private.tidy_name(raw text) returns text
language plpgsql immutable set search_path = '' as $$
declare s text; letters text;
begin
  if raw is null then return null; end if;
  s := regexp_replace(btrim(translate(raw, '’‘`', '''''''')), '\s+', ' ', 'g');
  letters := regexp_replace(s, '[^A-Za-z]', '', 'g');
  if s = '' then return s; end if;
  if not ((length(letters) > 1 and letters = upper(letters)) or letters = lower(letters)) then return s; end if;  -- mixed: as typed
  return (select string_agg(private.tidy_word(w), ' ' order by n) from unnest(string_to_array(s, ' ')) with ordinality x(w, n));
end $$;

create or replace function private.tidy_phone(raw text) returns text
language plpgsql immutable set search_path = '' as $$
declare d text;
begin
  if raw is null or btrim(raw) = '' then return null; end if;
  d := regexp_replace(raw, '\D', '', 'g');
  if length(d) = 11 and left(d, 1) = '1' then d := substr(d, 2); end if;
  if length(d) = 10 then return '(' || substr(d, 1, 3) || ') ' || substr(d, 4, 3) || '-' || substr(d, 7); end if;
  return regexp_replace(btrim(raw), '\s+', ' ', 'g');
end $$;

create or replace function private.tidy_profile() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.first_name := private.tidy_name(new.first_name);
  new.last_name := private.tidy_name(new.last_name);
  new.phone := private.tidy_phone(new.phone);
  new.venmo_handle := nullif(regexp_replace(regexp_replace(coalesce(new.venmo_handle, ''), '\s', '', 'g'), '^@+', ''), '');
  new.ghin_number := nullif(regexp_replace(coalesce(new.ghin_number, ''), '\D', '', 'g'), '');
  return new;
end $$;
create trigger aa_tidy before insert or update of first_name, last_name, phone, venmo_handle, ghin_number on public.profiles
  for each row execute function private.tidy_profile();

-- everyone already signed up (only rows that actually change)
update public.profiles set first_name = first_name
 where first_name is distinct from private.tidy_name(first_name) or last_name is distinct from private.tidy_name(last_name)
    or phone is distinct from private.tidy_phone(phone)
    or venmo_handle is distinct from nullif(regexp_replace(regexp_replace(coalesce(venmo_handle, ''), '\s', '', 'g'), '^@+', ''), '')
    or ghin_number is distinct from nullif(regexp_replace(coalesce(ghin_number, ''), '\D', '', 'g'), '');
