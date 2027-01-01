-- HAYASM upgrade 2: candidate pictures, governor race, all 12 Reps seats.
-- Paste ALL into Supabase > SQL Editor > Run. Safe to run again.
alter table candidates add column if not exists photo text;

insert into storage.buckets (id, name, public) values ('faces','faces',true) on conflict do nothing;
drop policy if exists hayasm_faces on storage.objects;
create policy hayasm_faces on storage.objects for insert to authenticated
  with check (bucket_id = 'faces' and public.is_admin());

insert into races(kind,title,lgas) values
 ('GOV','Governor of Bauchi State', array['Alkaleri','Bauchi','Bogoro','Dambam','Darazo','Dass','Gamawa','Ganjuwa','Giade','Itas/Gadau','Jama''are','Katagum','Kirfi','Misau','Ningi','Shira','Tafawa Balewa','Toro','Warji','Zaki']),
 ('REP','House of Reps: Alkaleri/Kirfi', array['Alkaleri','Kirfi']),
 ('REP','House of Reps: Bogoro/Dass/Tafawa Balewa', array['Bogoro','Dass','Tafawa Balewa']),
 ('REP','House of Reps: Toro', array['Toro']),
 ('REP','House of Reps: Darazo/Ganjuwa', array['Darazo','Ganjuwa']),
 ('REP','House of Reps: Misau/Dambam', array['Misau','Dambam']),
 ('REP','House of Reps: Ningi/Warji', array['Ningi','Warji']),
 ('REP','House of Reps: Katagum', array['Katagum']),
 ('REP','House of Reps: Gamawa', array['Gamawa']),
 ('REP','House of Reps: Zaki', array['Zaki']),
 ('REP','House of Reps: Jama''are/Itas-Gadau', array['Jama''are','Itas/Gadau']),
 ('REP','House of Reps: Shira/Giade', array['Shira','Giade'])
on conflict (title) do nothing;

-- placeholders only while sample data is still in use
insert into candidates(race_id,party,name)
 select r.id, p.party, 'Sample candidate ' || p.party from races r, (values ('AAA'),('BBB'),('CCC')) p(party)
 where exists(select 1 from units where code like 'SAMPLE%')
   and not exists(select 1 from candidates c where c.race_id = r.id);

create or replace function public_snapshot() returns json
language sql stable security definer set search_path = public as $$
with latest as (
  select distinct on (unit_id, race_id) * from reports where status = 'accepted'
  order by unit_id, race_id, id desc
)
select json_build_object(
  'time', now(),
  'sample', exists(select 1 from units where code like 'SAMPLE%'),
  'races', coalesce((select json_agg(json_build_object(
      'title', r.title, 'kind', r.kind,
      'units', (select count(*) from units u where u.lga = any(r.lgas)),
      'reported', (select count(*) from latest l where l.race_id = r.id),
      'proof', (select count(*) from latest l where l.race_id = r.id and l.sheet_path is not null),
      'candidates', coalesce((select json_agg(json_build_object('party', c.party, 'name', c.name, 'photo', c.photo,
          'votes', coalesce((select sum((l.votes->>c.party)::int) from latest l where l.race_id = r.id),0)) order by c.id)
        from candidates c where c.race_id = r.id), '[]'::json)
    ) order by r.id) from races r), '[]'::json),
  'updates', coalesce((select json_agg(x) from (
      select up.category, up.message, up.urgent, up.created_at, u.lga, u.ward, u.name as unit
      from updates up join units u on u.id = up.unit_id
      where up.status = 'public' order by up.id desc limit 30) x), '[]'::json)
) $$;

-- HAYASM: lets an agent choose their polling unit. Paste into Supabase SQL Editor > Run.
create or replace function choose_unit(p_code text) returns void
language plpgsql security definer set search_path = public as $$
declare u int;
begin
  select id into u from units where code = p_code;
  if u is null then raise exception 'That polling unit is not loaded yet. Tell the situation room.'; end if;
  update profiles set unit_id = u where id = auth.uid() and not verified;
end $$;
revoke execute on function choose_unit(text) from public, anon;
grant execute on function choose_unit(text) to authenticated;
