-- Этап 3 платформы: курсы, модули, уроки, опубликованные версии и файлы. Только новые таблицы.

create table courses (
    id uuid primary key default gen_random_uuid(),
    owner_id integer not null references users(id),
    slug text unique,                       -- адрес страницы курса: появляется при первой публикации и больше не меняется
    title text not null,
    summary text not null default '',
    description text not null default '',
    cover_file_id uuid,
    category text not null default '',
    level text not null default '',
    language text not null default 'ru',
    outcomes jsonb not null default '[]'::jsonb,
    requirements text not null default '',
    hours integer,
    status text not null default 'draft' check (status in ('draft', 'published', 'hidden', 'removed')),
    revision integer not null default 1,    -- правки полей курса: защита от двух вкладок
    published_version_id bigint,
    created_at timestamptz not null default now(),
    changed_at timestamptz not null default now(),  -- любая правка черновика
    published_at timestamptz,
    deleted_at timestamptz
);
create index courses_owner on courses (owner_id);

create table modules (
    id uuid primary key default gen_random_uuid(),
    course_id uuid not null references courses(id) on delete cascade,
    title text not null,
    position integer not null,
    created_at timestamptz not null default now(),
    deleted_at timestamptz
);
create index modules_course on modules (course_id);

create table lessons (
    id uuid primary key default gen_random_uuid(),
    course_id uuid not null references courses(id) on delete cascade,
    module_id uuid not null references modules(id) on delete cascade,
    title text not null,
    goal text not null default '',
    position integer not null,
    schema_version integer not null default 1,
    blocks jsonb not null default '[]'::jsonb,
    revision integer not null default 1,
    created_at timestamptz not null default now(),
    changed_at timestamptz not null default now(),
    deleted_at timestamptz
);
create index lessons_course on lessons (course_id);

-- Содержимое урока в опубликованных версиях. Неизменившийся урок хранится один раз, сколько бы раз ни публиковали курс.
create table lesson_snapshots (
    id bigserial primary key,
    lesson_id uuid not null references lessons(id) on delete cascade,
    checksum text not null,
    schema_version integer not null,
    content jsonb not null,
    unique (lesson_id, checksum)
);

create table course_versions (
    id bigserial primary key,
    course_id uuid not null references courses(id) on delete cascade,
    number integer not null,
    outline jsonb not null,                 -- поля курса, модули и уроки со ссылками на lesson_snapshots
    published_by integer references users(id) on delete set null,
    created_at timestamptz not null default now(),
    unique (course_id, number)
);
alter table courses add constraint courses_published_version foreign key (published_version_id) references course_versions(id);

create table files (
    id uuid primary key default gen_random_uuid(),
    owner_id integer not null references users(id),
    course_id uuid not null references courses(id) on delete cascade,
    name text not null,
    kind text not null check (kind in ('image', 'file')),
    mime text not null default '',          -- определяет сервер по содержимому
    size integer not null check (size > 0),
    width integer,
    height integer,
    status text not null default 'uploading' check (status in ('uploading', 'ready')),
    created_at timestamptz not null default now()
);
create index files_owner on files (owner_id);

create table file_chunks (
    file_id uuid not null references files(id) on delete cascade,
    n integer not null,
    data bytea not null,
    primary key (file_id, n)
);
alter table file_chunks alter column data set storage external;

create table app_secrets (
    name text primary key,
    value bytea not null
);
