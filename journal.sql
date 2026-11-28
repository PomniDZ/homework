begin;

create schema if not exists homework_private;
revoke all on schema homework_private from public, anon, authenticated;
grant usage on schema homework_private to authenticated;

-- Only a project administrator can add or remove a teacher.
create table homework_private.teachers (
  user_id uuid primary key references auth.users(id) on delete cascade
);

create table public.journal_classes (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references auth.users(id),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  school_year smallint not null check (school_year between 2000 and 2100)
);

create table homework_private.invites (
  class_id uuid primary key references public.journal_classes(id) on delete cascade,
  code uuid not null unique default gen_random_uuid()
);

create table public.journal_members (
  class_id uuid not null references public.journal_classes(id) on delete cascade,
  student_id uuid not null references auth.users(id) on delete cascade,
  student_name text not null check (char_length(btrim(student_name)) between 2 and 80),
  state text not null default 'pending' check (state in ('pending', 'active', 'rejected')),
  primary key (class_id, student_id)
);
create index journal_member_student on public.journal_members (student_id);

create table public.journal_homework (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.journal_classes(id) on delete cascade,
  subject text not null check (char_length(btrim(subject)) between 1 and 60),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  instructions text not null default '' check (char_length(instructions) <= 1000),
  due date not null,
  unique (class_id, id)
);
create index journal_homework_due on public.journal_homework (class_id, due);

create table public.journal_progress (
  class_id uuid not null,
  homework_id uuid not null,
  student_id uuid not null default auth.uid(),
  done boolean not null default false,
  planned_for date,
  note text not null default '' check (char_length(note) <= 500),
  primary key (class_id, student_id, homework_id),
  foreign key (class_id, homework_id) references public.journal_homework(class_id, id) on delete cascade,
  foreign key (class_id, student_id) references public.journal_members(class_id, student_id) on delete cascade
);
create index journal_progress_homework on public.journal_progress (class_id, homework_id);

create table public.journal_grades (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null,
  student_id uuid not null,
  subject text not null check (char_length(btrim(subject)) between 1 and 60),
  score smallint not null check (score between 1 and 5),
  kind text not null check (kind in ('current', 'final')),
  period text not null check (period in ('q1', 'q2', 'q3', 'q4', 'h1', 'h2', 'year')),
  graded_on date not null,
  note text not null default '' check (char_length(note) <= 250),
  check (kind = 'final' or period in ('q1', 'q2', 'q3', 'q4')),
  foreign key (class_id, student_id) references public.journal_members(class_id, student_id) on delete cascade
);
create index journal_grade_student on public.journal_grades (class_id, student_id, graded_on);
create unique index journal_unique_final
  on public.journal_grades (class_id, student_id, lower(subject), period) where kind = 'final';

revoke all on public.journal_classes, public.journal_members, public.journal_homework,
  public.journal_progress, public.journal_grades from public, anon, authenticated;
revoke all on homework_private.teachers, homework_private.invites from public, anon, authenticated;
grant select on public.journal_classes, public.journal_members to authenticated;
grant update (state) on public.journal_members to authenticated;
grant select, delete on public.journal_homework, public.journal_grades to authenticated;
grant insert (class_id, subject, title, instructions, due),
  update (subject, title, instructions, due) on public.journal_homework to authenticated;
grant insert (class_id, student_id, subject, kind, period, score, graded_on, note),
  update (subject, kind, period, score, graded_on, note) on public.journal_grades to authenticated;
grant select on public.journal_progress to authenticated;
grant insert (class_id, homework_id, student_id, done, planned_for, note),
  update (done, planned_for, note) on public.journal_progress to authenticated;

alter table homework_private.teachers enable row level security;
alter table homework_private.invites enable row level security;
alter table public.journal_classes enable row level security;
alter table public.journal_members enable row level security;
alter table public.journal_homework enable row level security;
alter table public.journal_progress enable row level security;
alter table public.journal_grades enable row level security;

create function homework_private.is_teacher() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from homework_private.teachers where user_id = (select auth.uid()));
$$;

create function homework_private.owns_class(target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select homework_private.is_teacher() and exists (
    select 1 from public.journal_classes where id = target and teacher_id = (select auth.uid())
  );
$$;

create function homework_private.in_class(target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.journal_members
    where class_id = target and student_id = (select auth.uid()) and state = 'active'
  );
$$;

create policy journal_classes_read on public.journal_classes for select to authenticated
  using (homework_private.owns_class(id) or homework_private.in_class(id) or exists (
    select 1 from public.journal_members m
    where m.class_id = journal_classes.id and m.student_id = (select auth.uid()) and m.state = 'pending'
  ));
create policy journal_members_read on public.journal_members for select to authenticated
  using (student_id = (select auth.uid()) or homework_private.owns_class(class_id));
create policy journal_members_teacher_update on public.journal_members for update to authenticated
  using (homework_private.owns_class(class_id))
  with check (homework_private.owns_class(class_id));

create policy journal_homework_read on public.journal_homework for select to authenticated
  using (homework_private.owns_class(class_id) or homework_private.in_class(class_id));
create policy journal_homework_teacher on public.journal_homework for all to authenticated
  using (homework_private.owns_class(class_id))
  with check (homework_private.owns_class(class_id));

create policy journal_progress_read on public.journal_progress for select to authenticated
  using (student_id = (select auth.uid()) and homework_private.in_class(class_id));
create policy journal_progress_insert on public.journal_progress for insert to authenticated
  with check (student_id = (select auth.uid()) and homework_private.in_class(class_id));
create policy journal_progress_update on public.journal_progress for update to authenticated
  using (student_id = (select auth.uid()) and homework_private.in_class(class_id))
  with check (student_id = (select auth.uid()) and homework_private.in_class(class_id));

create policy journal_grades_read on public.journal_grades for select to authenticated
  using (homework_private.owns_class(class_id)
    or (student_id = (select auth.uid()) and homework_private.in_class(class_id)));
create policy journal_grades_teacher on public.journal_grades for all to authenticated
  using (homework_private.owns_class(class_id))
  with check (homework_private.owns_class(class_id) and exists (
    select 1 from public.journal_members m
    where m.class_id = journal_grades.class_id
      and m.student_id = journal_grades.student_id and m.state = 'active'
  ));

create function homework_private.create_class(p_name text, p_year integer) returns uuid
language plpgsql security definer set search_path = '' as $$
declare new_class uuid;
begin
  if not homework_private.is_teacher() then
    raise exception using errcode = '42501', message = 'Teacher access required';
  end if;
  insert into public.journal_classes (teacher_id, name, school_year)
  values (auth.uid(), btrim(p_name), p_year) returning id into new_class;
  insert into homework_private.invites (class_id) values (new_class);
  return new_class;
end;
$$;

create function homework_private.invite_for(p_class uuid, p_rotate boolean) returns uuid
language plpgsql security definer set search_path = '' as $$
declare invite_code uuid;
begin
  if not homework_private.owns_class(p_class) then
    raise exception using errcode = '42501', message = 'Class owner required';
  end if;
  if p_rotate then
    update homework_private.invites set code = gen_random_uuid() where class_id = p_class
    returning code into invite_code;
  else
    select code into invite_code from homework_private.invites where class_id = p_class;
  end if;
  return invite_code;
end;
$$;

create function homework_private.join_class(p_code uuid, p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare target uuid;
declare actor uuid := auth.uid();
begin
  if actor is null or not exists (
    select 1 from auth.users where id = actor and email_confirmed_at is not null
  ) then
    raise exception using errcode = '42501', message = 'Confirmed email required';
  end if;
  select i.class_id into target from homework_private.invites i
    join public.journal_classes c on c.id = i.class_id
    join homework_private.teachers t on t.user_id = c.teacher_id
    where i.code = p_code and c.teacher_id <> actor
    for share of i;
  if target is null then
    raise exception using errcode = '22023', message = 'Invalid class invite';
  end if;
  insert into public.journal_members(class_id, student_id, student_name)
    values (target, actor, btrim(p_name)) on conflict do nothing;
  return target;
end;
$$;

create function public.journal_is_teacher() returns boolean
language sql stable security invoker set search_path = '' as $$
  select homework_private.is_teacher();
$$;
create function public.journal_create_class(p_name text, p_year integer) returns uuid
language sql security invoker set search_path = '' as $$
  select homework_private.create_class(p_name, p_year);
$$;
create function public.journal_invite(p_class uuid, p_rotate boolean default false) returns uuid
language sql security invoker set search_path = '' as $$
  select homework_private.invite_for(p_class, p_rotate);
$$;
create function public.journal_join(p_code uuid, p_name text) returns uuid
language sql security invoker set search_path = '' as $$
  select homework_private.join_class(p_code, p_name);
$$;
create function public.journal_save_progress(
  p_class uuid, p_homework uuid, p_done boolean, p_planned date, p_note text
) returns void
language sql security invoker set search_path = '' as $$
  insert into public.journal_progress (class_id, homework_id, student_id, done, planned_for, note)
  values (p_class, p_homework, auth.uid(), coalesce(p_done, false), p_planned, coalesce(p_note, ''))
  on conflict (class_id, student_id, homework_id)
  do update set
    done = coalesce(p_done, journal_progress.done),
    planned_for = case when p_note is null then journal_progress.planned_for else excluded.planned_for end,
    note = coalesce(p_note, journal_progress.note);
$$;

revoke execute on all functions in schema homework_private from public, anon, authenticated;
grant execute on function homework_private.is_teacher(), homework_private.owns_class(uuid),
  homework_private.in_class(uuid), homework_private.create_class(text, integer),
  homework_private.invite_for(uuid, boolean), homework_private.join_class(uuid, text) to authenticated;
revoke execute on function public.journal_is_teacher(), public.journal_create_class(text, integer),
  public.journal_invite(uuid, boolean), public.journal_join(uuid, text),
  public.journal_save_progress(uuid, uuid, boolean, date, text) from public, anon, authenticated;
grant execute on function public.journal_is_teacher(), public.journal_create_class(text, integer),
  public.journal_invite(uuid, boolean), public.journal_join(uuid, text),
  public.journal_save_progress(uuid, uuid, boolean, date, text) to authenticated;

notify pgrst, 'reload schema';
commit;
