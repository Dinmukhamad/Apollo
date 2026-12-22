-- Этап 1 платформы: роли, статус и имя аккаунта, приглашения преподавателей, журнал действий.
-- Только добавляет: прежний сайт и прежняя версия сервера работают с этими таблицами как раньше.

alter table users
    add column display_name text not null default '',
    add column role text not null default 'student' check (role in ('student', 'teacher', 'admin')),
    add column status text not null default 'active' check (status in ('active', 'blocked')),
    add column timezone text not null default 'Asia/Qyzylorda',
    add column legacy_access boolean not null default false;

-- Прежние курсы, их материалы с ответами, библиотека и общий лимит ИИ — только тем, кто был на сайте до платформы.
update users set legacy_access = true;

create table teacher_invites (
    id bigserial primary key,
    code_hash text not null unique,
    note text not null default '',
    created_by integer references users(id) on delete set null,
    created_at timestamptz not null default now(),
    expires_at timestamptz not null,
    used_by integer references users(id) on delete set null,
    used_at timestamptz,
    revoked_at timestamptz
);

create table audit_log (
    id bigserial primary key,
    at timestamptz not null default now(),
    actor_id integer references users(id) on delete set null,
    action text not null,
    target_type text not null default '',
    target_id text not null default '',
    details jsonb not null default '{}'::jsonb
);
create index audit_log_target on audit_log (target_type, target_id);
