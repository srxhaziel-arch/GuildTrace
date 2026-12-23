create table public.guildtrace_map_history (
  id bigint generated always as identity primary key,
  map text not null,
  action text not null check (action in ('added', 'deleted', 'restored')),
  entries jsonb not null check (jsonb_typeof(entries) = 'array'),
  created_at timestamptz not null default now(),
  restored_at timestamptz
);

alter table public.guildtrace_map_history enable row level security;
revoke all on public.guildtrace_map_history from public, anon, authenticated;
grant select on public.guildtrace_map_history to anon, authenticated;
create policy "Read shared GuildTrace history" on public.guildtrace_map_history
  for select to anon, authenticated using (true);

create function public.guildtrace_save_map(
  p_previous text, p_map text, p_guilds text[], p_edited text
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  snapshot jsonb;
begin
  if p_map is null or btrim(p_map) = '' or not exists (
    select 1 from unnest(p_guilds) as guild(name) where btrim(guild.name) <> ''
  ) then
    raise exception 'Map and guild names are required' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(307349, 1);
  if exists (
    select 1 from public.mapas_hideouts
    where radar = 'black-zone' and lower(btrim(map)) = lower(btrim(p_map))
      and map is distinct from p_previous
  ) then
    raise exception 'Map name already exists' using errcode = '23505';
  end if;

  if p_previous is not null then
    delete from public.mapas_hideouts where radar = 'black-zone' and map = p_previous;
    if not found then
      raise exception 'Map no longer exists' using errcode = 'P0002';
    end if;
  end if;

  with added as (
    insert into public.mapas_hideouts (map, guild_name, "lastEdited", radar)
    select btrim(p_map), btrim(guild.name), p_edited, 'black-zone'
    from unnest(p_guilds) with ordinality as guild(name, position)
    where btrim(guild.name) <> ''
    order by guild.position
    returning *
  )
  select jsonb_agg(to_jsonb(added) - 'id' order by added.id) into snapshot from added;

  if p_previous is null then
    insert into public.guildtrace_map_history (map, action, entries)
    values (btrim(p_map), 'added', snapshot);
  end if;
end;
$$;

create function public.guildtrace_delete_maps(p_maps text[]) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  deleted_count integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(307349, 1);
  with removed as (
    delete from public.mapas_hideouts
    where radar = 'black-zone' and map = any(p_maps)
    returning *
  )
  insert into public.guildtrace_map_history (map, action, entries)
  select removed.map, 'deleted', jsonb_agg(to_jsonb(removed) - 'id' order by removed.id)
  from removed
  group by removed.map;
  get diagnostics deleted_count = row_count;
  return deleted_count;
end;
$$;

create function public.guildtrace_manage_history(p_id bigint, p_restore boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  record_to_restore public.guildtrace_map_history%rowtype;
begin
  perform pg_catalog.pg_advisory_xact_lock(307349, 1);
  if p_restore is false then
    delete from public.guildtrace_map_history where id = p_id;
    return;
  end if;

  select * into record_to_restore from public.guildtrace_map_history
  where id = p_id and action = 'deleted' and restored_at is null;
  if not found then
    raise exception 'History entry is no longer recoverable' using errcode = 'P0002';
  end if;

  if exists (
    select 1 from public.mapas_hideouts where radar = 'black-zone'
      and lower(btrim(map)) = lower(btrim(record_to_restore.map))
  ) then
    raise exception 'Map name already exists' using errcode = '23505';
  end if;

  insert into public.mapas_hideouts
    (map, guild_name, guild_type, "lastEdited", created_at, radar, tier, calidad, alliance_name)
  select record_to_restore.map, snapshot.guild_name, snapshot.guild_type, snapshot."lastEdited",
    snapshot.created_at, 'black-zone', snapshot.tier, snapshot.calidad, snapshot.alliance_name
  from jsonb_array_elements(record_to_restore.entries) with ordinality as item(entry, position)
  cross join lateral jsonb_populate_record(null::public.mapas_hideouts, item.entry) as snapshot
  order by item.position;

  update public.guildtrace_map_history set restored_at = now() where id = p_id;
  insert into public.guildtrace_map_history (map, action, entries)
  values (record_to_restore.map, 'restored', record_to_restore.entries);
end;
$$;

revoke all on function public.guildtrace_save_map(text, text, text[], text) from public, anon, authenticated;
revoke all on function public.guildtrace_delete_maps(text[]) from public, anon, authenticated;
revoke all on function public.guildtrace_manage_history(bigint, boolean) from public, anon, authenticated;
grant execute on function public.guildtrace_save_map(text, text, text[], text) to anon, authenticated;
grant execute on function public.guildtrace_delete_maps(text[]) to anon, authenticated;
grant execute on function public.guildtrace_manage_history(bigint, boolean) to anon, authenticated;
