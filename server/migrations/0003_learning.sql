-- Этап 4 платформы: запись на курс и пройденные уроки. Только новые таблицы.

create table enrollments (
    user_id integer not null references users(id) on delete cascade,
    course_id uuid not null references courses(id) on delete cascade,
    access_basis text not null default 'free' check (access_basis in ('free')),  -- на каком основании открыт курс
    created_at timestamptz not null default now(),
    completed_at timestamptz,               -- впервые пройдены все уроки; новые уроки в следующей версии отметку не снимают
    primary key (user_id, course_id)
);
create index enrollments_course on enrollments (course_id);

-- Строка есть — урок пройден. Привязка к уроку, а не к версии курса: новая публикация прогресс не трогает.
create table lesson_progress (
    user_id integer not null,
    course_id uuid not null,
    lesson_id uuid not null references lessons(id) on delete cascade,
    completed_at timestamptz not null default now(),
    primary key (user_id, lesson_id),
    foreign key (user_id, course_id) references enrollments (user_id, course_id) on delete cascade
);
create index lesson_progress_course on lesson_progress (course_id, user_id);
