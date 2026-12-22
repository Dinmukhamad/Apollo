/* Тема до первой отрисовки, чтобы страница не мигала. Отдельный файл: CSP запрещает скрипты внутри страницы. */
(function () {
  var choice = null;
  try { choice = localStorage.getItem('apollo_theme'); } catch (e) { /* хранилище закрыто */ }
  var dark = choice === 'dark' || (choice !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]').content = dark ? '#000000' : '#F5F5F7';
})();
