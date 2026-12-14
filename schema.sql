-- Run once in Supabase > SQL Editor
create table profiles(
  id uuid primary key references auth.users on delete cascade,
  full_name text not null, nickname text, username text unique,
  position text not null check (position in ('President','Vice President','BOD','Monitor','USC Representative','Section Representative','Adviser')),
  department text,
  role text not null default 'officer' check (role in ('admin','adviser','officer')),
  status text not null default 'pending' check (status in ('pending','active','rejected','inactive'))
);
create table tasks(
  id bigint generated always as identity primary key,
  title text not null, description text,
  scope text not null default 'assigned' check (scope in ('assigned','office','department','university')),
  difficulty int not null default 20 check (difficulty in (10,20,30,50)),
  deadline timestamptz not null,
  assigned_to uuid not null references profiles,
  created_by uuid not null default auth.uid() references profiles,
  status text not null default 'Pending Acceptance',
  report text, feedback text, reviewed_by uuid references profiles, reviewed_at timestamptz,
  archived boolean not null default false, created_at timestamptz default now()
);
create table checklist(id bigint generated always as identity primary key,
  task_id bigint not null references tasks on delete cascade, label text not null, done boolean not null default false);
create table points(task_id bigint primary key references tasks, officer_id uuid references profiles, points int, awarded_at timestamptz default now());
create table notifications(id bigint generated always as identity primary key,
  user_id uuid references profiles on delete cascade, message text, created_at timestamptz default now());
create table announcements(id bigint generated always as identity primary key,
  title text not null, content text not null, priority text default 'Normal',
  posted_by uuid default auth.uid() references profiles, created_at timestamptz default now());

create function who() returns text language sql stable security definer set search_path=public as $$
  select case when role<>'officer' then role when position='President' then 'president' else 'officer' end
  from profiles where id=auth.uid() and status='active' $$;

create function new_user() returns trigger language plpgsql security definer set search_path=public as $$
declare m jsonb := new.raw_user_meta_data;
begin
  insert into profiles(id,full_name,nickname,username,position,department)
  values(new.id,m->>'full_name',m->>'nickname',m->>'username',m->>'position',m->>'department');
  insert into notifications(user_id,message) select id,'New registration: '||(m->>'full_name') from profiles where role='admin';
  return new;
end $$;
create trigger on_signup after insert on auth.users for each row execute function new_user();

create function notify() returns trigger language plpgsql security definer set search_path=public as $$
begin
  if tg_table_name='profiles' then
    if old.status<>new.status then insert into notifications(user_id,message) values(new.id,'Your account is now '||new.status); end if;
  elsif tg_op='INSERT' then
    insert into notifications(user_id,message) values(new.assigned_to,'New task: '||new.title);
  elsif old.status<>new.status then
    insert into notifications(user_id,message) values(
      case when new.status in ('Completed','Revision Required','Cancelled') then new.assigned_to else new.created_by end,
      new.title||' is now '||new.status);
  end if;
  return new;
end $$;
create trigger task_note after insert or update on tasks for each row execute function notify();
create trigger profile_note after update on profiles for each row execute function notify();

alter table profiles enable row level security;
alter table tasks enable row level security;
alter table checklist enable row level security;
alter table points enable row level security;
alter table notifications enable row level security;
alter table announcements enable row level security;

create policy p_read on profiles for select using (id=auth.uid() or who() is not null);
create policy p_admin on profiles for update using (who()='admin');
create policy t_read on tasks for select using (who() is not null and (
  assigned_to=auth.uid() or created_by=auth.uid() or who() in ('admin','adviser','president')
  or scope in ('office','university')
  or (scope='department' and (select department from profiles where id=auth.uid())=(select department from profiles where id=assigned_to))));
create policy t_add on tasks for insert with check (
  who() in ('adviser','president') and created_by=auth.uid() and status='Pending Acceptance' and reviewed_by is null
  and exists(select 1 from profiles where id=assigned_to and role='officer' and status='active'));
create policy c_read on checklist for select using (exists(select 1 from tasks where id=task_id));
create policy c_add on checklist for insert with check (exists(select 1 from tasks where id=task_id and created_by=auth.uid()));
create policy pts_read on points for select using (who() is not null);
create policy n_read on notifications for select using (user_id=auth.uid());
create policy a_read on announcements for select using (who() is not null);
create policy a_add on announcements for insert with check (who() in ('admin','adviser','president') and posted_by=auth.uid());

-- All task changes go through these functions, so status and points can't be faked
create function task_action(p_id bigint, p_action text, p_text text default null) returns void
language plpgsql security definer set search_path=public as $$
declare t tasks; me uuid := auth.uid(); r text := coalesce(who(),'');
begin
  select * into t from tasks where id=p_id and not archived for update;
  if t.id is null or r='' then raise exception 'Not allowed'; end if;
  if p_action='accept' and me=t.assigned_to and t.status='Pending Acceptance' then
    update tasks set status='Accepted' where id=p_id;
  elsif p_action='reject' and me=t.assigned_to and t.status='Pending Acceptance' and coalesce(p_text,'')<>'' then
    update tasks set status='Rejected', feedback=p_text where id=p_id;
  elsif p_action='submit' and me=t.assigned_to and t.status in ('Accepted','Ongoing','Revision Required') and coalesce(p_text,'')<>'' then
    update tasks set status='For Review', report=p_text where id=p_id;
  elsif p_action in ('approve','revise') and t.status='For Review' and me<>t.assigned_to and (me=t.created_by or r in ('adviser','president')) then
    update tasks set status=case p_action when 'approve' then 'Completed' else 'Revision Required' end,
      feedback=p_text, reviewed_by=me, reviewed_at=now() where id=p_id;
    if p_action='approve' then insert into points values(p_id,t.assigned_to,t.difficulty) on conflict do nothing; end if;
  elsif p_action='cancel' and me=t.created_by and t.status<>'Completed' then
    update tasks set status='Cancelled', archived=true where id=p_id;
  else raise exception 'Not allowed';
  end if;
end $$;

create function toggle_item(p_id bigint) returns void language plpgsql security definer set search_path=public as $$
declare tid bigint;
begin
  update checklist c set done=not done from tasks t
  where c.id=p_id and t.id=c.task_id and t.assigned_to=auth.uid() and who() is not null
    and t.status in ('Accepted','Ongoing','Revision Required') returning t.id into tid;
  update tasks set status='Ongoing' where id=tid and status='Accepted';
end $$;

-- After registering your own account, make it the Admin:
-- update profiles set role='admin', status='active' where username='YOUR_USERNAME';
