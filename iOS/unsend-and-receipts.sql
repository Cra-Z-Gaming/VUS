-- Run ONCE in Supabase > SQL Editor, after requests-and-cleanup.sql and before using the new Messages.html
alter table public.conversation_members add column seen_at timestamptz;
create table public.unsent (
  message_id text primary key, conversation_id text not null,
  sender_id uuid not null references public.profiles(id) on delete cascade);
alter table public.unsent enable row level security;  -- no policies: only the functions below touch it

create function public.chat_send(cid text, payload jsonb, everyone boolean) returns void language sql security definer set search_path = public as $$
  select realtime.send(payload, 'chat', 'msg:' || m.user_id, true) from conversation_members m
  where m.conversation_id::text = cid and m.user_id <> auth.uid()
    and (everyone or not exists (select 1 from blocks b where (b.blocker, b.blocked) in ((m.user_id, auth.uid()), (auth.uid(), m.user_id)))) $$;

create function public.chat_ping(cid text, kind text) returns void language plpgsql security definer set search_path = public as $$
begin
  -- nothing is sent from a message request you haven't accepted
  if kind not in ('seen', 'typing') or not exists (select 1 from conversation_members where conversation_id::text = cid and user_id = auth.uid() and accepted) then return; end if;
  if kind = 'seen' then update conversation_members set seen_at = now() where conversation_id::text = cid and user_id = auth.uid(); end if;
  perform chat_send(cid, jsonb_build_object('cid', cid, 'kind', kind, 'uid', auth.uid(), 'at', now()), false);
end $$;

create function public.unsend(mid text) returns void language plpgsql security definer set search_path = public as $$
declare c text;
begin
  delete from messages where id::text = mid and sender_id = auth.uid() returning conversation_id::text into c;
  if c is null then raise exception 'This message is too old to unsend.'; end if;
  insert into unsent values (mid, c, auth.uid());
  perform chat_send(c, jsonb_build_object('cid', c, 'kind', 'unsend', 'mid', mid), true);
end $$;

create function public.unsent_ids(ids text[]) returns setof text language sql security definer set search_path = public as $$
  select u.message_id from unsent u join conversation_members m on m.conversation_id::text = u.conversation_id and m.user_id = auth.uid()
  where u.message_id = any(ids) $$;

-- unsent messages still count toward the 3-message request limit
create or replace function public.on_message() returns trigger language plpgsql security definer set search_path = public as $$
declare other record;
begin
  if not (select is_group from conversations where id = new.conversation_id) then
    select user_id, accepted into other from conversation_members where conversation_id = new.conversation_id and user_id <> new.sender_id limit 1;
    if exists (select 1 from blocks where blocker = other.user_id and blocked = new.sender_id)
       or (not other.accepted and
           (select count(*) from messages where conversation_id = new.conversation_id and sender_id = new.sender_id)
         + (select count(*) from unsent where conversation_id = new.conversation_id::text and sender_id = new.sender_id) >= 3)
    then raise exception 'Waiting for a reply.'; end if;
  end if;
  update conversation_members set accepted = true where conversation_id = new.conversation_id and user_id = new.sender_id and not accepted;
  perform mark(new.sender_id, true);
  return new;
end $$;

revoke execute on function public.chat_send(text, jsonb, boolean) from public, anon, authenticated;
revoke execute on function public.chat_ping(text, text), public.unsend(text), public.unsent_ids(text[]) from public, anon;
grant execute on function public.chat_ping(text, text), public.unsend(text), public.unsent_ids(text[]) to authenticated;
