/* Apollo: прежние имена копий в браузере.
   Сайт раньше назывался StepL, и копии в браузере лежали под именами stepl_… (localStorage) и stepl-… (базы IndexedDB).
   Теперь они называются apollo_… и apollo-…: этот файл переносит их на новые имена и стирает старые. Записи аккаунта —
   на сервере; в браузере только копии, чтобы страница открывалась сразу и работала без сети, и пара пометок устройства.

   Подключается первым на обеих страницах (index.html, english.html), до скриптов, которые читают копии.
   localStorage переносится сразу, при загрузке. Базы IndexedDB — когда страница впервые к ним обращается:
   ApolloRename.idb(старая, новая, хранилище) переносит записи один раз за загрузку страницы, страница ждёт этого
   и потом открывает новую базу. Старое стирается только после того, как копия записана на новом месте; если перенос
   не удался, он повторится при следующем открытии. */
(() => {
  'use strict';
  const OLD = 'stepl_', NEW = 'apollo_';
  let keys = [];
  try { keys = Object.keys(localStorage).filter(k => k.startsWith(OLD)); } catch (e) { /* хранилище недоступно — переносить нечего */ }
  for (const k of keys) {
    try {
      const n = NEW + k.slice(OLD.length), v = localStorage.getItem(k);
      localStorage.removeItem(k);  // сначала освобождаем место: копия под двумя именами могла бы не поместиться
      if (v !== null && localStorage.getItem(n) === null) {
        try { localStorage.setItem(n, v); } catch (e) { localStorage.setItem(k, v); }  // не поместилось — остаётся под старым именем
      }
    } catch (e) { /* эту копию перенесём в следующий раз */ }
  }

  const moves = {};
  /* записи базы from (хранилище store) — в базу to, те, которых там ещё нет; потом база from удаляется */
  function idb(from, to, store) {
    return moves[from] ??= new Promise(done => {
      let r;
      try { r = indexedDB.open(from); } catch (e) { return done(); }
      r.onupgradeneeded = () => r.transaction.abort();  // старой базы нет — и не создаём её
      r.onerror = r.onblocked = () => done();
      r.onsuccess = () => {
        const old = r.result, keep = () => { old.close(); done(); };
        const drop = () => { old.close(); try { indexedDB.deleteDatabase(from); } catch (e) { /* */ } done(); };
        if (!old.objectStoreNames.contains(store)) return drop();
        const rows = [];
        let t;
        try { t = old.transaction(store, 'readonly'); } catch (e) { return keep(); }
        const c = t.objectStore(store).openCursor();
        c.onsuccess = () => { const cur = c.result; if (cur) { rows.push([cur.key, cur.value]); cur.continue(); } };
        t.onerror = t.onabort = keep;
        t.oncomplete = () => {
          if (!rows.length) return drop();
          let w;
          try { w = indexedDB.open(to, 1); } catch (e) { return keep(); }
          w.onupgradeneeded = () => { if (!w.result.objectStoreNames.contains(store)) w.result.createObjectStore(store); };
          w.onerror = w.onblocked = keep;
          w.onsuccess = () => {
            const db = w.result;
            let tx;
            try { tx = db.transaction(store, 'readwrite'); } catch (e) { db.close(); return keep(); }
            const s = tx.objectStore(store);
            for (const [k, v] of rows) { const q = s.count(k); q.onsuccess = () => { if (!q.result) s.put(v, k); }; }
            tx.oncomplete = () => { db.close(); drop(); };
            tx.onerror = tx.onabort = () => { db.close(); keep(); };
          };
        };
      };
    });
  }
  window.ApolloRename = { idb };
})();
