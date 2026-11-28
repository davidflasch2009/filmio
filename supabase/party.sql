-- filmio: Filmabend – Freunde per Link einladen und gemeinsam swipen, bis alle denselben Film sehen wollen.
--
-- Gäste haben kein Konto. Zugang nur über den geheimen Code im Link (Runde) und ein geheimes Kennwort
-- pro Mitspieler (bleibt im Browser des Handys). Die Tabellen sind für niemanden direkt lesbar –
-- alles läuft über die Funktionen unten (security definer).

create table if not exists public.filmio_party (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  host_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'lobby' check (status in ('lobby', 'running', 'closed')),
  -- Filter des Gastgebers (und wo das Nachladen weitermacht).
  filters jsonb not null default '{}'::jsonb,
  -- Die Filme in der Reihenfolge, in der alle sie sehen.
  deck jsonb not null default '[]'::jsonb,
  deck_rev integer not null default 1,
  created_at timestamptz not null default now(),
  closed_at timestamptz
);

create table if not exists public.filmio_party_member (
  id uuid primary key default gen_random_uuid(),
  party_id uuid not null references public.filmio_party(id) on delete cascade,
  secret text not null unique,
  name text not null,
  is_host boolean not null default false,
  -- null = dabei; left = selbst ausgestiegen; removed = vom Gastgeber entfernt.
  gone text check (gone in ('left', 'removed')),
  joined_at timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  -- Gastgeber hat „Warten“ gewählt (gilt bis zur nächsten Abwesenheit).
  wait_ack timestamptz
);
create index if not exists filmio_party_member_party on public.filmio_party_member (party_id);

create table if not exists public.filmio_party_vote (
  party_id uuid not null references public.filmio_party(id) on delete cascade,
  member_id uuid not null references public.filmio_party_member(id) on delete cascade,
  tmdb_id integer not null,
  yes boolean not null,
  voted_at timestamptz not null default now(),
  primary key (member_id, tmdb_id)
);
create index if not exists filmio_party_vote_party on public.filmio_party_vote (party_id, tmdb_id);

create table if not exists public.filmio_party_match (
  party_id uuid not null references public.filmio_party(id) on delete cascade,
  tmdb_id integer not null,
  matched_at timestamptz not null default now(),
  primary key (party_id, tmdb_id)
);

alter table public.filmio_party enable row level security;
alter table public.filmio_party_member enable row level security;
alter table public.filmio_party_vote enable row level security;
alter table public.filmio_party_match enable row level security;
revoke all on public.filmio_party, public.filmio_party_member, public.filmio_party_vote, public.filmio_party_match from anon, authenticated;

-- Zufälliger Hex-Text (122 Bit je uuid).
create or replace function public.filmio_party_token(p_len integer)
returns text language sql volatile set search_path = '' as $$
  select substr(replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''), 1, p_len)
$$;
revoke all on function public.filmio_party_token(integer) from public, anon, authenticated;

-- Treffer: alle verbliebenen Mitspieler (mindestens zwei) haben nach rechts gewischt. Treffer bleiben erhalten.
create or replace function public.filmio_party_check(p_party uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  select count(*) into n from public.filmio_party_member where party_id = p_party and gone is null;
  if n < 2 then return; end if;
  insert into public.filmio_party_match (party_id, tmdb_id)
  select v.party_id, v.tmdb_id
  from public.filmio_party_vote v
  join public.filmio_party_member m on m.id = v.member_id and m.gone is null
  where v.party_id = p_party and v.yes
  group by v.party_id, v.tmdb_id
  having count(*) = n
  on conflict do nothing;
end $$;
revoke all on function public.filmio_party_check(uuid) from public, anon, authenticated;

-- Neue Runde (nur der Account-Inhaber). Eine offene Runde des Gastgebers wird dabei geschlossen.
create or replace function public.filmio_party_create(p_name text, p_filters jsonb, p_deck jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  nm text := left(btrim(coalesce(p_name, '')), 24);
  pid uuid;
  c text := public.filmio_party_token(20);
  s text := public.filmio_party_token(40);
begin
  if uid is null then raise exception 'filmio: Nicht angemeldet.'; end if;
  if jsonb_typeof(p_deck) is distinct from 'array' or jsonb_array_length(p_deck) > 600 then
    raise exception 'filmio: Ungültige Filmliste.';
  end if;
  if nm = '' then nm := 'Gastgeber'; end if;
  -- Aufräumen: geschlossene Runden nach einem Tag, alle nach drei Tagen.
  delete from public.filmio_party
    where created_at < now() - interval '3 days' or closed_at < now() - interval '1 day';
  update public.filmio_party set status = 'closed', closed_at = now() where host_id = uid and status <> 'closed';
  insert into public.filmio_party (code, host_id, filters, deck)
    values (c, uid, coalesce(p_filters, '{}'::jsonb), p_deck) returning id into pid;
  insert into public.filmio_party_member (party_id, secret, name, is_host) values (pid, s, nm, true);
  return jsonb_build_object('code', c, 'secret', s);
end $$;
revoke all on function public.filmio_party_create(text, jsonb, jsonb) from public, anon;
grant execute on function public.filmio_party_create(text, jsonb, jsonb) to authenticated;

-- Offene Runde des Gastgebers (um von einem anderen Gerät zurückzukommen). null = keine.
create or replace function public.filmio_party_mine()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('code', p.code, 'secret', m.secret)
  from public.filmio_party p
  join public.filmio_party_member m on m.party_id = p.id and m.is_host
  where p.host_id = auth.uid() and p.status <> 'closed'
  order by p.created_at desc
  limit 1
$$;
revoke all on function public.filmio_party_mine() from public, anon;
grant execute on function public.filmio_party_mine() to authenticated;

-- Beitreten (oder mit dem gemerkten Kennwort wieder einsteigen). Gibt das Kennwort zurück.
create or replace function public.filmio_party_join(p_code text, p_name text, p_secret text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  p public.filmio_party;
  m public.filmio_party_member;
  nm text := left(btrim(coalesce(p_name, '')), 24);
  s text;
begin
  select * into p from public.filmio_party where code = p_code for update;
  if not found or p.status = 'closed' then raise exception 'filmio: Dieser Filmabend ist beendet.'; end if;
  if p_secret is not null then
    select * into m from public.filmio_party_member where party_id = p.id and secret = p_secret;
    if found then
      update public.filmio_party_member
        set gone = null, last_seen = now(), wait_ack = null,
            name = case when nm <> '' and not is_host then nm else name end
        where id = m.id;
      return m.secret;
    end if;
  end if;
  if nm = '' then raise exception 'filmio: Bitte gib einen Spitznamen ein.'; end if;
  if (select count(*) from public.filmio_party_member where party_id = p.id) >= 20 then
    raise exception 'filmio: Die Runde ist voll.';
  end if;
  s := public.filmio_party_token(40);
  insert into public.filmio_party_member (party_id, secret, name) values (p.id, s, nm);
  return s;
end $$;
revoke all on function public.filmio_party_join(text, text, text) from public;
grant execute on function public.filmio_party_join(text, text, text) to anon, authenticated;

-- Stand der Runde für einen Mitspieler (zählt zugleich als „bin noch da“).
-- Die Filmliste kommt nur mit, wenn sie sich seit p_deck_rev geändert hat.
create or replace function public.filmio_party_state(p_code text, p_secret text, p_deck_rev integer default 0)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p public.filmio_party;
  m public.filmio_party_member;
  host_name text;
begin
  select * into p from public.filmio_party where code = p_code;
  if not found or p.status = 'closed' then return jsonb_build_object('status', 'closed'); end if;
  select name into host_name from public.filmio_party_member where party_id = p.id and is_host;
  if p_secret is not null then
    select * into m from public.filmio_party_member where party_id = p.id and secret = p_secret;
  end if;
  if m.id is null then
    return jsonb_build_object('status', p.status, 'hostName', host_name, 'me', null);
  end if;
  if m.gone is null then
    update public.filmio_party_member set last_seen = now() where id = m.id;
  end if;
  return jsonb_build_object(
    'status', p.status,
    'hostName', host_name,
    'me', jsonb_build_object('id', m.id, 'name', m.name, 'host', m.is_host, 'gone', m.gone),
    'members', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', x.id, 'name', x.name, 'host', x.is_host,
        'present', x.id = m.id or x.last_seen > now() - interval '30 seconds'
      ) order by x.joined_at), '[]'::jsonb)
      from public.filmio_party_member x where x.party_id = p.id and x.gone is null
    ),
    'deckRev', p.deck_rev,
    'deck', case when p.deck_rev = p_deck_rev then null else p.deck end,
    'filters', p.filters,
    'votes', (
      select coalesce(jsonb_object_agg(v.tmdb_id::text, v.yes), '{}'::jsonb)
      from public.filmio_party_vote v where v.member_id = m.id
    ),
    'matches', (
      select coalesce(jsonb_agg(t.tmdb_id order by t.matched_at, t.tmdb_id), '[]'::jsonb)
      from public.filmio_party_match t where t.party_id = p.id
    ),
    -- Nur der Gastgeber erfährt, wer seit 30 Sekunden keine Verbindung hatte (einmal pro Abwesenheit).
    'absent', case when m.is_host and m.gone is null then (
      select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name) order by x.last_seen), '[]'::jsonb)
      from public.filmio_party_member x
      where x.party_id = p.id and x.gone is null and not x.is_host
        and x.last_seen <= now() - interval '30 seconds'
        and (x.wait_ack is null or x.wait_ack < x.last_seen)
    ) else '[]'::jsonb end
  );
end $$;
revoke all on function public.filmio_party_state(text, text, integer) from public;
grant execute on function public.filmio_party_state(text, text, integer) to anon, authenticated;

-- Abstimmen: rechts (yes) oder links. Eine Stimme pro Film, änderbar.
create or replace function public.filmio_party_vote(p_code text, p_secret text, p_tmdb_id integer, p_yes boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  p public.filmio_party;
  m public.filmio_party_member;
begin
  -- Sperre pro Runde: gleichzeitige letzte Stimmen dürfen den Treffer nicht verpassen.
  select * into p from public.filmio_party where code = p_code for update;
  if not found or p.status = 'closed' then raise exception 'filmio: Dieser Filmabend ist beendet.'; end if;
  if p.status <> 'running' then raise exception 'filmio: Die Runde hat noch nicht begonnen.'; end if;
  select * into m from public.filmio_party_member where party_id = p.id and secret = p_secret and gone is null;
  if not found then raise exception 'filmio: Du bist nicht mehr in der Runde.'; end if;
  if not p.deck @> jsonb_build_array(jsonb_build_object('id', p_tmdb_id)) then
    raise exception 'filmio: Diesen Film gibt es in der Runde nicht.';
  end if;
  insert into public.filmio_party_vote (party_id, member_id, tmdb_id, yes)
    values (p.id, m.id, p_tmdb_id, coalesce(p_yes, false))
    on conflict (member_id, tmdb_id) do update set yes = excluded.yes, voted_at = now();
  update public.filmio_party_member set last_seen = now() where id = m.id;
  perform public.filmio_party_check(p.id);
end $$;
revoke all on function public.filmio_party_vote(text, text, integer, boolean) from public;
grant execute on function public.filmio_party_vote(text, text, integer, boolean) to anon, authenticated;

-- „Runde verlassen“ (Gäste). Danach zählen nur noch die Stimmen der übrigen.
create or replace function public.filmio_party_leave(p_code text, p_secret text)
returns void language plpgsql security definer set search_path = '' as $$
declare p public.filmio_party;
begin
  select * into p from public.filmio_party where code = p_code for update;
  if not found or p.status = 'closed' then return; end if;
  update public.filmio_party_member set gone = 'left'
    where party_id = p.id and secret = p_secret and not is_host and gone is null;
  perform public.filmio_party_check(p.id);
end $$;
revoke all on function public.filmio_party_leave(text, text) from public;
grant execute on function public.filmio_party_leave(text, text) to anon, authenticated;

-- Aktionen des Gastgebers: start, close, remove (p_member), wait (p_member), add (p_cards, p_filters).
create or replace function public.filmio_party_host(
  p_code text, p_secret text, p_action text,
  p_member uuid default null, p_cards jsonb default null, p_filters jsonb default null
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  p public.filmio_party;
  fresh jsonb;
begin
  select * into p from public.filmio_party where code = p_code for update;
  if not found or p.status = 'closed' then raise exception 'filmio: Dieser Filmabend ist beendet.'; end if;
  if not exists (
    select 1 from public.filmio_party_member where party_id = p.id and secret = p_secret and is_host
  ) then
    raise exception 'filmio: Das darf nur der Gastgeber.';
  end if;

  if p_action = 'start' then
    update public.filmio_party set status = 'running' where id = p.id and status = 'lobby';
  elsif p_action = 'close' then
    update public.filmio_party set status = 'closed', closed_at = now() where id = p.id;
  elsif p_action = 'remove' then
    update public.filmio_party_member set gone = 'removed'
      where id = p_member and party_id = p.id and not is_host and gone is null;
    perform public.filmio_party_check(p.id);
  elsif p_action = 'wait' then
    update public.filmio_party_member set wait_ack = now() where id = p_member and party_id = p.id;
  elsif p_action = 'add' then
    -- Neue Filme hinten anhängen; was schon in der Runde ist, kommt kein zweites Mal.
    select coalesce(jsonb_agg(c.card order by c.n), '[]'::jsonb) into fresh
    from (
      select distinct on (e.card->'id') e.card, e.n
      from jsonb_array_elements(coalesce(p_cards, '[]'::jsonb)) with ordinality as e(card, n)
      where jsonb_typeof(e.card->'id') = 'number'
        and not p.deck @> jsonb_build_array(jsonb_build_object('id', e.card->'id'))
      order by e.card->'id', e.n
    ) c;
    if jsonb_array_length(p.deck) + jsonb_array_length(fresh) > 600 then
      raise exception 'filmio: Mehr Filme passen nicht in eine Runde.';
    end if;
    update public.filmio_party
      set deck = p.deck || fresh,
          deck_rev = case when jsonb_array_length(fresh) > 0 then p.deck_rev + 1 else p.deck_rev end,
          filters = coalesce(p_filters, p.filters)
      where id = p.id;
  else
    raise exception 'filmio: Unbekannte Aktion.';
  end if;
end $$;
revoke all on function public.filmio_party_host(text, text, text, uuid, jsonb, jsonb) from public;
grant execute on function public.filmio_party_host(text, text, text, uuid, jsonb, jsonb) to anon, authenticated;
