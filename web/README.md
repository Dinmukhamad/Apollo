# Новый сайт Apollo

React, TypeScript, Vite. Работает с тем же API (`server/`) и теми же аккаунтами, что прежний сайт.

## Запуск

```bash
# API, из корня репозитория
DATABASE_URL=postgresql://… OPEN_REGISTRATION=1 INVITE_CODE=test uvicorn server.main:app --port 8000
# сайт
cd web && npm ci && npm run dev
```

Адрес API — `VITE_API_URL`: `.env` для сборки, `.env.development` для локальной работы.

## Проверки

| Команда | Что делает |
|---|---|
| `npx tsc`, `npm run lint` | Типы и стиль. Вставка HTML в страницу запрещена правилом |
| `npm test` | Правила полей, задача против ботов, безопасный возврат после входа |
| `TEST_DATABASE_URL=… npm run e2e` | Браузер с настоящим API: вход, регистрация, восстановление, профиль, приглашения, доступность WCAG 2.2 AA. Снимки — в `e2e/shots/`. В CI ещё Safari и iPhone |

## Устройство

- `src/api/schema.d.ts` собирается из API. После изменений на сервере: `python3 tools/openapi.py` в корне, затем `npm run types`.
- `src/session.tsx` — кто вошёл. Токен лежит в `localStorage`, поэтому чужой скрипт на странице означает кражу аккаунта: CSP (`vite.config.ts`) разрешает только свои скрипты и запросы только к API.
- `src/ui/kit.tsx` — общие кнопки, поля и сообщения; `src/styles.css` — цвета и размеры обеих тем.
- Права проверяет сервер. Скрытая кнопка — не защита.
