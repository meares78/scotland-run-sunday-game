-- Exchange fix: an offer voided because its match was halved is a settlement too. If the official result is later
-- corrected (e.g. halved -> a win), it now goes under review like any other settled offer.
create or replace function private.exchange_settle_bet(p_bet uuid)
returns table (offer_id uuid, status public.exchange_status)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  o public.exchange_offers;
  r public.bet_results;
begin
  return query select * from private.exchange_sweep(p_bet);
  for o in select * from public.exchange_offers x where x.bet_id = p_bet
             and (x.status in ('accepted', 'locked', 'pending_result', 'settled') or (x.status = 'voided' and x.outcome = 'push'))
           order by x.created_at for update loop
    select * into r from public.bet_results where bet_id = p_bet and market = o.market;
    continue when not found;
    if o.status = 'settled' or o.status = 'voided' then   -- settled, or voided because the match was halved
      if r.outcome is distinct from o.outcome then
        perform private.exchange_move(o, 'under_review', 'The result was corrected after this offer settled',
                                      jsonb_build_object('settled_outcome', o.outcome, 'new_outcome', r.outcome));
        offer_id := o.id; status := 'under_review'; return next;
      end if;
    elsif o.status = 'pending_result' and r.outcome = 'void' then
      continue;  -- still no result
    else
      offer_id := o.id; status := private.exchange_apply(o, r.outcome, 'Settled from the official result'); return next;
    end if;
  end loop;
end $$;
