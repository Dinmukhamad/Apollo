# Задание: недели 19, 20 и 22–32 курса English

Это задание для ИИ-помощника, который собирает оставшиеся недели. Недели 1–18 и 21 уже на сайте. Публикует их другая сессия после проверки, поэтому здесь нужно только написать файлы недель и отчёт.

## Что сделать

Для каждой недели из списка ниже создай один файл `protected/english/wNN.json`: `w19.json`, `w20.json`, `w22.json` … `w32.json`. Недели можно делать по одной или параллельно. Неделя считается готовой, когда выполнено всё, что в разделе «Готово, когда».

## Правила работы (важно для проверки)

1. **Меняй только свои файлы недель.** Не трогай:
   - `program.json`, `words.json` и другие недели;
   - код сайта (`public/`, `server/`) и инструменты (`tools/`);
   - `english/PLAN.md`, `english/AUTHORING.md`.

   Не коммить и не пушь.
2. **Проверяй только командой** `python3 tools/english/build.py --week NN`. Полная сборка (`build.py` без `--week` и с `--only`) записывает общие файлы сайта. Её запускает тот, кто публикует.
3. **Вспомогательные скрипты** держи в отдельной папке на каждую неделю, например `…/scratchpad/wNN/`. Скрипт должен писать только в свой `wNN.json`. Чужие скрипты не запускай: однажды чужой генератор перезаписал `w12.json` данными недели 6.
4. **Слова не должны повторяться** ни с `words.json`, ни с другими неделями. Проверка недели показывает повторы, заменяй такие слова другими из тех же диалогов. Если две недели пишутся одновременно, повтор всплывёт позже. Перед отчётом прогони проверку ещё раз.
5. **Ссылки и диалоги VOA** бери из кэша буква в букву: `python3 tools/english/voa.py 2-NN`. У уровня 2 нет speaking и pron, у урока 2-08 нет mp3: этих ключей просто не пиши. Убирай только ремарки в скобках, сноски и явные сбои разбора, реплики не переписывай.

## Сначала прочитай

- `english/AUTHORING.md` — формат и правила, особенно раздел «Режим без русского (недели 19–32)»: у этих недель `"lang": "en"`, все задания на простом английском.
- Образцы:
  - `protected/english/w21.json` — неделя мира 4 в режиме без русского, ближайший образец;
  - `protected/english/w18.json` и `w06.json` — для структуры.
- `english/PLAN.md` — раздел 9, описания миров 4–6 и ворота миров.

## Общее для всех недель

- **Уровень и подсказки.** `level` "B1", у мира 6 — "B1+". В разговорах уроков подсказок нет или 1–2, у босса их нет. Босс: 12 ходов, в последних неделях миров 14.
- **Беглость и числа.**
  - `fluency.seconds` — [180, 120, 90].
  - `numbers.kinds` — виды из списка в AUTHORING.md. Для каждой недели они указаны ниже.
- **Ссылки дня живой речи.**
  - Мир 4: British Council B1 — `https://learnenglish.britishcouncil.org/free-resources/listening/b1`.
  - Мир 5: Corey Schafer — `https://www.youtube.com/@coreyms` («One Python video by Corey Schafer on a topic you already know»).
  - Лёгкий день: `https://easy-languages.org/easy-english`.
- **Объём письма.** Уроки — 120–180 слов, повторение — 150–180, босс — 150–180.
- **Ученик и Python-курс.** Ученик параллельно проходит на сайте Python Backend. Учебный проект — **Pulse Lite**: логины, оценки и коины операторов, отчёты. Стек растёт от Python к Git, pytest, JSON, SQL, HTTP и FastAPI.

## Недели

Формат строки: тема разговора · письмо · грамматика · фразы недели · звук · IDE по дням · `numbers.kinds` · тематический набор.

### Мир 4 «Свободный разговор»

- **19 · `Работа и собеседование`.** VOA L2: 1 «Budget Cuts», 2 «The Interview», 3 «He Said – She Said».
  - Разговор: собеседование на стажировку, затем пересказ другу, о чём спрашивали. Босс — собеседование с неожиданным вопросом и звонок другу.
  - Письмо: отклик на стажировку, 150 слов.
  - Грамматика: косвенная речь (*She said that…, He told me…, She asked if…*), ошибки *He said me*, *She asked where do I live*.
  - Фразы: *Tell me about yourself · My strengths are… · Could you clarify the question? · He told me he was busy · I look forward to hearing from you*.
  - Звук: вежливая интонация в просьбах.
  - IDE: d1 — основы FastAPI и сообщения uvicorn; d2 — Swagger UI `/docs` (Try it out, Execute, Responses); d3 — косвенная речь в баг-репортах и чатах; d6 — HTTP-заголовки и ошибка CORS.
  - `numbers.kinds`: ["money", "date", "teen"].
  - Набор: `w19-jobs`.
- **20 · `Поездка мечты`.** VOA L2: 4 «Run Away With the Circus!», 5 «Greatest Vacation of All Time», 6 «Will It Float?».
  - Разговор: турагентство. Босс — бронирование поездки, у одного варианта скрытая проблема.
  - Письмо: отзыв о поездке, 150 слов.
  - Грамматика: превосходная степень, *will/won't*, *I bet…*, первое условное.
  - Фразы: *It was the best trip of my life · It depends on the price · What's included? · I bet it'll be fun · Is there a discount?*
  - Звук: ритм, ударение на смысловых словах.
  - IDE: d1 — ошибки валидации FastAPI (422, Field required); d2 — path- и query-параметры; d3 — слова дизайна API (ресурс, версии, пагинация); d6 — страница репозитория на GitHub (лицензия, Star, Fork).
  - `numbers.kinds`: ["price", "percent", "date"].
  - Набор: `w20-travel`.
- **22 · `Проблемы в дороге`.** VOA L2: 10 «Visit to Peru», 11 «The Big Snow», 12 «Run! Bees!».
  - Разговор: аэропорт, рейс отменён. Босс — добиться решения: перебронь, отель, ваучер, возврат денег.
  - Письмо: жалоба авиакомпании, 150 слов.
  - Грамматика: *must, have to, can't*; догадки *it must be / might be / can't be*.
  - Фразы: *My flight has been canceled · Is there any way you could…? · What are my options? · It must be the weather · I'd like a refund*.
  - Звук: *gonna, wanna, gotta, kinda* на слух. Слово gonna уже есть в неделе 7.
  - IDE: d1 — догадки при отладке; d2 — кэш (hit/miss, TTL); d3 — 429, retry, backoff; d6 — сообщения об инциденте (Investigating → Resolved, postmortem).
  - `numbers.kinds`: ["time", "apt", "date"].
  - Набор: `w22-airport`.
- **23 · `Проблема и решение`.** VOA L2: 13 «Save the Bees!», 14 «Made for Each Other», 15 «Before and After».
  - Разговор: уговорить соседа прийти на уборку парка. Босс — сосед возражает.
  - Письмо: эссе «проблема → решение», 180 слов.
  - Грамматика: пассивный залог; *however, therefore, on the other hand*.
  - Фразы: *The main problem is… · What can we do about it? · For one thing… · Compared to before… · That's a good point, but…*
  - Звук: ударение в длинных словах.
  - IDE: d1 — пассив в документации; d2 — DeprecationWarning и changelog; d3 — окружения dev/staging/production и откат; d6 — описание pull request.
  - `numbers.kinds`: ["percent", "year", "distance"].
  - Набор: `w23-environment`.
- **24 · `А что, если…`.** VOA L2: 16 «Find Your Joy!», 17 «Flour Baby, Part 1», 18 «Flour Baby, Part 2».
  - Неделя закрывает мир 4: в задании письма дня живой речи дай Write & Improve, `https://writeandimprove.com/free`.
  - Разговор: игра *What would you do if…?*. Босс — 14 ходов, с неожиданной проблемой.
  - Письмо: *If I had a free year*, 180 слов.
  - Грамматика: второе условное, *If I were you, I'd…*.
  - Фразы: *If I were you, I'd… · What would you do if…? · It makes me happy · I'm responsible for… · That's a tough one*.
  - Звук: сокращение *'d*.
  - IDE: d1 — масштабирование («If we had 10x users…»); d2 — слова архитектуры; d3 — компромиссы (trade-off, it depends); d6 — ретроспектива.
  - `numbers.kinds`: ["money", "age", "year"].
  - Набор: `w24-dreams`.

### Мир 5 «English для разработчика»

- **25 · `Кто я как разработчик`.** VOA L2: 19 «Movie Night», 20 «The Test Drive», 21 «Trash to Treasure, Part 1».
  - Разговор: знакомство на IT-митапе, рассказ о Pulse Lite и стеке.
  - Письмо: README Pulse Lite.
  - Грамматика: *I've been learning…*, *which / that / who*.
  - Фразы: *I'm learning backend development · It's a small API that tracks coins and ratings · What's your tech stack? · I'm still figuring it out*.
  - Звук: queue, cache, schema, variable.
  - IDE: d1 — разделы README; d2 — стек; d3 — трудные слова вслух; d6 — профиль GitHub и блок About.
  - `numbers.kinds`: ["year", "percent", "age"].
  - Набор: `w25-dev`.
- **26 · `Стендап и команда`.** VOA L2: 22 «Trash to Treasure, Part 2», 23 «Rock Star», 24 «I Feel Super!».
  - Разговоры d1–d3 и босса — с `"standup": true`. В `role` описан тимлид и о чём он спрашивает, но работа ученика не выдумывается: сайт сам добавит его журнал.
  - Письмо: сообщения в рабочий чат.
  - Грамматика: вежливые просьбы (*Could you…? Would you mind -ing…?*).
  - Фразы: *Yesterday I fixed… · Today I'm going to work on… · I'm blocked by… · Could you take a look at my pull request? · I'll get back to you*.
  - Звук: окончания fixed, pushed, added, tested.
  - IDE: d1 — фразы стендапа; d2 — этикет чата; d3 — просьба о ревью; d6 — слова встреч.
  - `numbers.kinds`: ["time", "weekday", "date"].
  - Набор: `w26-team`.
- **27 · `Баги и ревью`.** Два урока VOA L2: 25 «Only Human», 26 «Look-alikes». Дни: d1–d2 — уроки, d3 — review, d4 — boss, d5 — light.
  - Разговор: созвон с тестировщиком, воспроизвести баг.
  - Письмо: баг-репорт и 5 сообщений коммитов.
  - Грамматика: *expected / actual*, *should have + V3*, повелительное наклонение в коммитах.
  - Фразы: *Steps to reproduce… · It works on my machine · It returns None instead of an empty list · Could you rename this variable? · Good catch!*
  - Звук: названия символов.
  - IDE: d1 — шаблон баг-репорта; d2 — символы вслух; d5 — комментарии ревью.
  - `numbers.kinds`: ["percent", "time", "teen"].
  - Набор: `w27-bugs`.
- **28 · `Объясняю код`.** Два урока VOA L2: 27 «Fish out of Water», 28 «For the Birds».
  - Разговор: объяснить новичку функцию Pulse Lite.
  - Письмо: описание эндпоинта (что принимает, что возвращает, какие ошибки).
  - Грамматика: пассив в объяснениях, *first / then / finally*, *whether*.
  - Фразы: *First, it checks whether… · If the input is invalid, it returns an error · Basically… · Does that make sense? · Let me walk you through it*.
  - Звук: паузы и ударение.
  - IDE: d1 — объяснить функцию по шагам; d2 — документация эндпоинта; d5 — проверить понимание, слова доски.
  - `numbers.kinds`: ["time", "percent", "teen"].
  - Набор: `w28-explain`.
- **29 · `Техническое интервью`.** Два урока VOA L2: 29 «Where There's Smoke…», 30 «Dream a Little Dream».
  - Неделя закрывает мир 5: ворота — стендап, 15-минутное интервью, README.
  - Разговор: 15-минутное junior-интервью по темам Python-курса.
  - Письмо: сопроводительное письмо, 180 слов.
  - Грамматика: смягчение (*I'm not 100% sure, but…*).
  - Фразы: *That's a good question · Let me think out loud · I haven't used it in production, but… · In my last project I… · Could you give me an example?*
  - Звук: уверенная интонация.
  - IDE: d1 — слова интервью и O-нотация вслух; d2 — метод STAR; d5 — думать вслух.
  - `numbers.kinds`: ["money", "date", "year"].
  - Набор: `w29-interview`.

### Мир 6 «Поездка и работа» (без уроков VOA)

Уроки без `voa`. Свой диалог в `transcript`, 10–14 реплик; его озвучивает сайт. Поле `media` по желанию: {`title`, `url`: `https://easy-languages.org/easy-english`}. `replay` дня живой речи — id дней-уроков, например `["w30d1", "w30d2", "w30d3"]`. `credit` — без VOA, например «Диалоги недели написаны для курса; живая речь — Easy English».

- **30 · `Большая поездка`.**
  - Уроки: d1 — паспортный контроль и объявления в аэропорту; d2 — такси и заселение в отель; d3 — потерянный багаж и аптека или врач.
  - Босс: день поездки с тремя проблемами.
  - Письмо: письмо в отель и отзыв после поездки.
  - Фразы: *I have a reservation under… · What's the purpose of your visit? · Could you call me a taxi? · I think there's a mistake on my bill · I need to see a doctor*.
  - Звук: буквы в кодах брони (B/V, M/N).
  - IDE: d1 — часовые пояса и ISO 8601; d2 — работа в дороге (VPN, SSH, «Connection timed out»); d3 — Unicode, UTF-8, локали; d6 — Git офлайн («ahead of 'origin/main' by 3 commits»).
  - `numbers.kinds`: ["time", "price", "room"].
  - Набор: `w30-trip`.
- **31 · `Работа и люди`.**
  - Уроки: d1 — созвон команды; d2 — демо проекта и вопросы; d3 — знакомство на конференции.
  - Босс: 5-минутный рассказ о проекте и трудные вопросы, 14 ходов.
  - Письмо: текст слайдов и выступления.
  - В заданиях `final` предложи два разговора по 15 минут с живыми людьми (Tandem, HelloTalk, клуб — без ссылок).
  - IDE: d1 — видеозвонки (mute, share screen); d2 — живое демо; d3 — нетворкинг (LinkedIn, GitHub); d6 — вклад в open source.
  - `numbers.kinds`: ["time", "date", "percent"].
  - Набор: `w31-people`.
- **32 · `Финал`.** Дни: d1–d2 — уроки, d3 — review, d4 — boss, d5 — light.
  - Уроки: d1 — «Looking back», разговор о пройденном пути, повторение всех времён; d2 — «Next steps to B2».
  - Review: в `final` — ответить на те же три вопроса недели 0 и сравнить записи в «Прогрессе» («Тогда и сейчас»); EF SET `https://efset.org/ef-set-50`; Write & Improve.
  - Босс: финальный разговор, 16 ходов.
  - Письмо: план на три месяца к B2.
  - IDE: d1 — резюме разработчика, глаголы действия; d2 — ресурсы на английском (документация, доклады); d5 — тег финальной версии и release notes.
  - `numbers.kinds`: ["year", "percent", "date"].
  - Набор: `w32-final`.

## Готово, когда

Для каждой недели:

1. `python3 tools/english/build.py --week NN` выводит «проверка недели пройдена». Прогони команду последней, после всех правок.
2. Прочитаны все ответы (`a`), все строки диктанта и все `why`. Каждая цитата `why` есть в диалоге.
3. У недели есть `"lang": "en"` и `numbers.kinds`. Ссылки VOA совпадают с кэшем.

## Отчёт (по-русски, коротко — по нему неделю проверяют и публикуют)

Для каждой недели одним блоком:

```
wNN «Название» — проверка недели пройдена: да
файл: protected/english/wNN.json; других файлов не менял: да
дни: d1 <грамматика> | <IDE> | <разговор>; d2 …; …
счёт: вопросов …, упражнений …, слов … (наборы …)
правки VOA: <какие ремарки и сбои убраны>
повторы слов: <что заменено>
сомнения: <что проверить вживую>
```

Если неделю не удалось закончить, так и напиши: какой шаг остался.
