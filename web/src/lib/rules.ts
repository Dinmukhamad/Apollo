/* Те же правила, что на сервере (server/auth.py): подсказка сразу, но решает сервер. */
export const PASSWORD_MIN = 10;
const LOGIN_OK = /^[a-z0-9][a-z0-9_.-]{2,31}$/;

export function loginProblem(value: string): string | null {
  const login = value.trim().toLowerCase();
  if (!login) return 'Введи логин.';
  if (LOGIN_OK.test(login)) return null;
  if (login.length < 3 || login.length > 32) return 'Нужно от 3 до 32 символов.';
  return 'Подойдут латинские буквы, цифры, точка, дефис и подчёркивание. Первой — буква или цифра.';
}

export function passwordProblem(value: string): string | null {
  if (!value) return 'Придумай пароль.';
  return value.length < PASSWORD_MIN ? `Нужно не меньше ${PASSWORD_MIN} символов, сейчас ${value.length}.` : null;
}

/** Куда вернуться после входа: только страница этого же сайта, иначе ссылкой можно увести на чужой. */
export function safeNext(value: string | null): string {
  return value && /^\/(?![/\\])/.test(value) && !/[\t\r\n]/.test(value) ? value : '/';
}
