"""Прежнее имя сайта в браузере (public/rename.js): копии stepl_… в localStorage и базы IndexedDB stepl-library и
stepl-en-audio при первом открытии переезжают на имена apollo_… и apollo-…, старые стираются, ничего не теряется."""
from common import *

SEED = """async()=>{
  localStorage.setItem('stepl_en_v1:me', JSON.stringify({state:{probe:'english'},revision:3,dirty:true}));
  localStorage.setItem('stepl_focus_ui:me', JSON.stringify({fab:{side:'left',y:0.4},dirty:false}));
  localStorage.setItem('stepl_lib_read', JSON.stringify({fs:24,ff:'sans'}));
  localStorage.setItem('stepl_en_no_sr', '1');
  localStorage.setItem('stepl_probe', 'old'); localStorage.setItem('apollo_probe', 'new');
  const put = (name, store, key, text) => new Promise((ok, no) => {
    const r = indexedDB.open(name, 1); r.onupgradeneeded = () => r.result.createObjectStore(store);
    r.onerror = () => no(r.error);
    r.onsuccess = () => { const d = r.result, t = d.transaction(store, 'readwrite'); t.objectStore(store).put(new Blob([text]), key); t.oncomplete = () => { d.close(); ok(); }; };
  });
  await put('stepl-library', 'files', 'f:7', 'book bytes');
  await put('stepl-en-audio', 'rec', 'me:w1d1:say', 'voice bytes');
}"""
READ = """async([name, store, key])=>{
  const d = await new Promise(ok => { const r = indexedDB.open(name, 1); r.onupgradeneeded = () => r.result.createObjectStore(store); r.onsuccess = () => ok(r.result); });
  const v = await new Promise(ok => { const q = d.transaction(store).objectStore(store).get(key); q.onsuccess = () => ok(q.result); });
  d.close(); return v ? await v.text() : null;
}"""
NAMES = "async()=>(await indexedDB.databases()).map(d=>d.name).sort()"

with sync_playwright() as p:
    b = p.chromium.launch(); api = FakeAPI()
    c, pg, errs = page(b, api, 'me')
    pg.goto('http://127.0.0.1:8765/manifest.webmanifest'); pg.evaluate(SEED)
    pg.goto('http://127.0.0.1:8765/#courses'); pg.wait_for_selector('.course-card'); pg.wait_for_timeout(500)
    ls = pg.evaluate("Object.fromEntries(Object.keys(localStorage).filter(k=>/^(stepl|apollo)_/.test(k)).map(k=>[k,localStorage.getItem(k)]))")
    check("localStorage: старых имён stepl_… не осталось", not [k for k in ls if k.startswith('stepl_')], sorted(ls))
    check("копии переехали под apollo_… без изменений",
          json.loads(ls.get('apollo_en_v1:me', 'null')) == {'state': {'probe': 'english'}, 'revision': 3, 'dirty': True}
          and json.loads(ls.get('apollo_lib_read', 'null')) == {'fs': 24, 'ff': 'sans'} and ls.get('apollo_en_no_sr') == '1'
          and 'apollo_focus_ui:me' in ls, sorted(ls))
    check("если под новым именем уже есть копия — она остаётся, старая стирается", ls.get('apollo_probe') == 'new')
    pg.evaluate("Promise.all([ApolloRename.idb('stepl-library','apollo-library','files'),ApolloRename.idb('stepl-en-audio','apollo-en-audio','rec')])")
    check("файлы книг переехали в apollo-library", pg.evaluate(READ, ['apollo-library', 'files', 'f:7']) == 'book bytes')
    check("голосовые записи English переехали в apollo-en-audio", pg.evaluate(READ, ['apollo-en-audio', 'rec', 'me:w1d1:say']) == 'voice bytes')
    pg.wait_for_timeout(300); names = pg.evaluate(NAMES)
    check("старые базы stepl-library и stepl-en-audio удалены", 'stepl-library' not in names and 'stepl-en-audio' not in names, names)
    pg.reload(); pg.wait_for_selector('.course-card'); pg.evaluate("ApolloRename.idb('stepl-library','apollo-library','files')"); pg.wait_for_timeout(200)
    check("при следующем открытии переносить нечего и старая база не создаётся заново", 'stepl-library' not in pg.evaluate(NAMES)
          and pg.evaluate(READ, ['apollo-library', 'files', 'f:7']) == 'book bytes')
    check("нет ошибок JS", not errs, errs[:2])
    c.close(); b.close()
print(f"{sum(res)}/{len(res)}"); sys.exit(0 if all(res) else 1)
