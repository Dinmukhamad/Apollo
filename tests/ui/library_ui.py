"""Библиотека (public/library.js) на подменённом API (FakeLibrary в common.py): добавление книг и аудиокниг частями,
читалка EPUB / FB2 / TXT / PDF, плеер с главами, место чтения и закладки в записях книги, мини-плеер на других страницах,
правка, удаление, квота, телефон и тёмная тема. Файлы для проверки собираются здесь же, во временной папке."""

import io, json, math, struct, sys, tempfile, wave, zipfile, zlib
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import FakeAPI, FORBIDDEN, check, page, res, sync_playwright

URL = 'http://127.0.0.1:8765/'
SHOTS = Path(__file__).resolve().parent / 'shots'; SHOTS.mkdir(exist_ok=True)
TMP = Path(tempfile.mkdtemp(prefix='apollo-lib-'))


# ---- файлы для проверки ----
def make_epub(path):
    z = zipfile.ZipFile(path, 'w')
    z.writestr(zipfile.ZipInfo('mimetype'), 'application/epub+zip')  # без сжатия, как велит EPUB
    z.writestr('META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>', zipfile.ZIP_DEFLATED)
    z.writestr('OEBPS/content.opf', '''<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Тестовая книга EPUB</dc:title><dc:creator>Анна Автор</dc:creator><dc:language>ru</dc:language></metadata>
<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="c1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/><item id="img" href="img/dot.png" media-type="image/png"/></manifest>
<spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>''', zipfile.ZIP_DEFLATED)
    z.writestr('OEBPS/nav.xhtml', '<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="text/ch1.xhtml">Первая глава</a></li><li><a href="text/ch2.xhtml#end">Вторая глава</a></li></ol></nav></body></html>', zipfile.ZIP_DEFLATED)
    long = ''.join(f'<p>Абзац {i}: в начале было слово, и слово было длинным, чтобы страницу можно было прокрутить.</p>' for i in range(60))
    z.writestr('OEBPS/text/ch1.xhtml', f'''<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>1</title><style>p{{color:red}}</style><script>window.HACKED=1</script></head>
<body><h1 id="top" onclick="window.HACKED=2">Глава первая</h1><p class="x" style="color:red">Начало <a href="ch2.xhtml#end">ссылка на конец</a> и <a href="https://example.org/">внешняя</a>.</p><img src="../img/dot.png" alt="точка" onerror="window.HACKED=3"/>
<iframe src="https://example.org"></iframe><form><input value="x"/></form>{long}</body></html>''', zipfile.ZIP_DEFLATED)
    z.writestr('OEBPS/text/ch2.xhtml', '<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Глава вторая</h1><p>Середина второй главы.</p>' + ''.join(f'<p>Строка {i}.</p>' for i in range(40)) + '<p id="end">Конец книги здесь.</p></body></html>', zipfile.ZIP_DEFLATED)
    png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', 1, 1, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(b'\x00\xff\x00\x00')) + chunk(b'IEND', b'')
    z.writestr('OEBPS/img/dot.png', png)
    z.close()


def chunk(kind, data):
    return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xffffffff)


def make_fb2(path):
    secs = ''.join(f'<section><title><p>Глава {k}</p></title>' + ''.join(f'<p>Текст главы {k}, абзац {i}.</p>' for i in range(30)) + ('<p>Сноска<a l:href="#n1" type="note">[1]</a> тут.</p>' if k == 1 else '') + '</section>' for k in (1, 2, 3))
    xml = f'''<?xml version="1.0" encoding="windows-1251"?><FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
<description><title-info><author><first-name>Лев</first-name><last-name>Толстой</last-name></author><book-title>Повесть FB2</book-title><lang>ru</lang></title-info></description>
<body><title><p>Повесть FB2</p></title>{secs}</body><body name="notes"><title><p>Примечания</p></title><section id="n1"><title><p>1</p></title><p>Это текст сноски.</p></section></body></FictionBook>'''
    path.write_bytes(xml.encode('cp1251'))


def make_txt(path):
    parts = ['Несколько слов от автора.\n\n']
    for k in (1, 2):
        parts.append(f'Глава {k}. Название главы\n\n' + '\n\n'.join(f'Строка {i} главы {k}: ёжик в тумане.' for i in range(25)) + '\n\n')
    path.write_bytes(''.join(parts).encode('cp1251'))


def make_pdf(path, pages=3):
    objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [%s] /Count %d >>' % (' '.join(f'{3 + 2 * i} 0 R' for i in range(pages)), pages)]
    for i in range(pages):
        objs.append(f'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /Contents {4 + 2 * i} 0 R /Resources << /Font << /F1 {3 + 2 * pages} 0 R >> >> >>')
        stream = f'BT /F1 28 Tf 40 300 Td (Page {i + 1}) Tj ET 0 0 1 rg 40 40 {60 + 40 * i} 60 re f'
        objs.append(f'<< /Length {len(stream)} >>\nstream\n{stream}\nendstream')
    objs.append('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
    out = io.BytesIO(); out.write(b'%PDF-1.4\n'); offs = []
    for n, o in enumerate(objs, 1):
        offs.append(out.tell()); out.write(f'{n} 0 obj\n{o}\nendobj\n'.encode('latin1'))
    x = out.tell(); out.write(f'xref\n0 {len(objs) + 1}\n0000000000 65535 f \n'.encode() + ''.join(f'{o:010d} 00000 n \n' for o in offs).encode())
    out.write(f'trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{x}\n%%EOF\n'.encode())
    path.write_bytes(out.getvalue())


def make_wav(path, seconds, freq):
    with wave.open(str(path), 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(8000)
        w.writeframes(b''.join(struct.pack('<h', int(8000 * math.sin(2 * math.pi * freq * i / 8000))) for i in range(int(8000 * seconds))))


make_epub(TMP / 'book.epub'); make_fb2(TMP / 'povest.fb2'); make_txt(TMP / 'zametki.txt'); make_pdf(TMP / 'slides.pdf')
AUD = TMP / 'aud'; AUD.mkdir()
make_wav(AUD / 'Сказка 02.wav', 3, 330); make_wav(AUD / 'Сказка 01.wav', 3, 440)
big = TMP / 'big.txt'; big.write_bytes(('Глава 1\n\n' + 'Слово. ' * 380000).encode())  # ~5 МБ: три части по 2 МБ


def add(pg, files, wait_title=None, course=None):
    pg.click('#lbPage [data-lib="add"]'); pg.wait_for_selector('#lbAdd[open]')
    pg.set_input_files('#lbFiles', [str(f) for f in files])
    pg.wait_for_selector('#lbAdd [data-lib="create"]:not([disabled])', timeout=15000)
    if wait_title: pg.wait_for_function("t=>document.querySelector('#lbTitle')?.value===t", arg=wait_title, timeout=10000)
    if course: pg.select_option('#lbCourseNew', course)
    pg.click('#lbAdd [data-lib="create"]')
    pg.wait_for_selector('#lbAdd', state='hidden')


# ---- читалка листает страницы (public/pages.js): что лежит на открытых страницах ----
ON_PAGE = """sel=>{const b=ApolloLibrary._test.book();if(!b)return null;for(const l of b.visible()){const q=l.box.getBoundingClientRect();
  for(const e of l.box.querySelectorAll(sel)){const r=e.getClientRects()[0];if(r&&r.width&&r.left>=q.left-1&&r.right<=q.right+1&&r.top>=q.top-1&&r.bottom<=q.bottom+1)return [r.left+r.width/2,r.top+r.height/2]}}return null}"""
SEEN = """()=>{const b=ApolloLibrary._test.book();let t='';if(b)for(const l of b.visible()){const q=l.box.getBoundingClientRect();
  for(const e of l.box.querySelectorAll('h1,h2,h3,p,li')){const r=e.getBoundingClientRect();if(r.width&&r.right>q.left+1&&r.left<q.right-1&&r.bottom>q.top+1&&r.top<q.bottom-1)t+=e.textContent+'\\n'}}return t}"""
SETTLED = "()=>{const b=ApolloLibrary._test.book();return !!(b&&b.pos&&!b.turn&&!b.planning)}"


def at(pg):
    """[глава, страница], когда лист лёг"""
    pg.wait_for_function(SETTLED, timeout=10000)
    return pg.evaluate("(b=>[b.pos.s,b.pos.p])(ApolloLibrary._test.book())")


def lands(pg, want, timeout=6000):
    """True, когда книга легла на [глава, страница]"""
    return waits(pg, "()=>{const b=ApolloLibrary._test.book();return !!(b&&b.pos&&!b.turn&&!b.planning&&b.pos.s===%d&&b.pos.p===%d)}" % tuple(want), timeout)


def seek(pg, sel, n=20):
    """листать вперёд, пока sel не окажется на открытой странице; → его середина на экране"""
    for _ in range(n):
        at(pg)
        xy = pg.evaluate(ON_PAGE, sel)
        if xy: return xy
        pg.keyboard.press('ArrowRight')
    return None


def waits(pg, js, timeout=5000):
    """True when the condition comes true in time: the reader's header follows the text one frame later."""
    try:
        pg.wait_for_function(js, timeout=timeout); return True
    except Exception:
        return False


def item(api, title):
    return next((it for it in api.lib.items.values() if it['title'] == title), None)


def done(api, title):
    it = item(api, title)
    return bool(it) and all(api.lib.files[f]['complete'] for f in it['files'])


with sync_playwright() as p:
    for E in ('chromium',):
        b = getattr(p, E).launch(args=['--autoplay-policy=no-user-gesture-required'])
        api = FakeAPI()
        c, pg, errs = page(b, api, 'reader')
        pg.goto(URL + '#courses'); pg.wait_for_selector('.course-card'); pg.wait_for_timeout(300)
        tabs = pg.evaluate("[...document.querySelectorAll('#tabs .tab')].map(t=>[t.dataset.view,t.innerText.trim(),t.getAttribute('aria-current')])")
        check(f"{E}: у сайта два раздела — «Мои курсы» и «Библиотека»", tabs == [['courses', 'Мои курсы', 'page'], ['books', 'Библиотека', None]], tabs)
        check(f"{E}: на «Моих курсах» только курсы, книг нет", pg.locator('#view [data-lib], #view .lb-item').count() == 0)
        pg.click('#tabs [data-view="books"]'); pg.wait_for_selector('#lbPage')
        check(f"{E}: вкладка «Библиотека» ведёт на #books", pg.evaluate("location.hash") == '#books' and 'Библиотека' in pg.title() and pg.locator('#tabs [data-view="books"][aria-current="page"]').count() == 1)
        check(f"{E}: библиотека — свой раздел, без пути «Мои курсы / …»", pg.locator('#view .crumbs').count() == 0 and pg.locator('#lbPage .lb-drop').count() == 1)
        pg.click('#tabs [data-view="courses"]'); pg.wait_for_selector('.course-card')
        pg.click('.course-card [data-view="today"]'); pg.wait_for_selector('.quest')
        check(f"{E}: в курсе — вкладки курса, а не разделов сайта", pg.locator('#tabs .tab').count() == 6 and pg.locator('#tabs [data-view="books"]').count() == 0)
        pg.evaluate("location.hash='#books'"); pg.wait_for_selector('#lbPage')

        # 1) EPUB: название и автор из файла, загрузка, читалка, очистка, ссылки, оглавление, закладка, место
        add(pg, [TMP / 'book.epub'], wait_title='Тестовая книга EPUB', course='english')
        pg.wait_for_function("()=>!document.querySelector('[data-lib=\"cancel\"]')", timeout=15000)
        it = item(api, 'Тестовая книга EPUB')
        check(f"{E}: EPUB загружен целиком, автор и курс из окна", done(api, 'Тестовая книга EPUB') and it['author'] == 'Анна Автор' and it['course'] == 'english',
              it and {k: it[k] for k in ('author', 'course')})
        check(f"{E}: байты в «базе» — те же, что в файле", api.lib.data(it['files'][0]) == (TMP / 'book.epub').read_bytes())
        pg.click(f'[data-lib="open"][data-id="{it["id"]}"]'); pg.wait_for_selector('#lbReader[open] .pv.on .lb-text h1')
        check(f"{E}: книга открылась по адресу #books/ID", pg.evaluate("location.hash") == f'#books/{it["id"]}')
        txt = pg.evaluate("[...document.querySelectorAll('.lb-text')].map(e=>e.innerHTML).join('')")
        check(f"{E}: из книги не попали скрипты, стили, iframe, формы и обработчики", not any(x in txt.lower() for x in ('<script', '<style', '<iframe', '<form', '<input', 'onclick', 'onerror', 'style=', 'class="x"'))
              and pg.evaluate("window.HACKED===undefined"), txt[:300])
        check(f"{E}: картинка из EPUB показана (blob:)", pg.evaluate("document.querySelector('.lb-text img')?.src.startsWith('blob:')"))
        check(f"{E}: внешняя ссылка — в новой вкладке", pg.evaluate("(a=>a&&a.target==='_blank'&&a.rel.includes('noopener'))(document.querySelector('.lb-text a[href^=\"https\"]'))"))
        check(f"{E}: где мы — глава 1 из 2", waits(pg, "()=>document.querySelector('#lbRWhere').innerText.includes('глава 1 из 2')"), pg.inner_text('#lbRWhere'))
        sp = pg.evaluate("(b=>[b.spread,b.visible().length,document.querySelectorAll('.pv.on').length])(ApolloLibrary._test.book())")
        check(f"{E}: на широком экране — разворот из двух страниц", sp == [True, 2, 2], sp)
        check(f"{E}: страница — без прокрутки, текст разложен колонками", pg.evaluate("(m=>m.scrollHeight<=m.clientHeight+1)(document.querySelector('#lbRMain'))")
              and pg.evaluate("getComputedStyle(document.querySelector('.pv.on .lb-text')).columnWidth") != 'auto')
        waits(pg, "()=>ApolloLibrary._test.book().total>0", 8000)
        folios = pg.evaluate("[...document.querySelectorAll('.pv.on .pv-num')].map(e=>e.textContent).sort()")
        check(f"{E}: номера страниц внизу — 1 и 2, в шапке «стр. 1 из N»", folios == ['1', '2'] and waits(pg, "()=>/стр\\. 1 из \\d+/.test(document.querySelector('#lbRWhere').innerText)"), (folios, pg.inner_text('#lbRWhere')))
        heads = pg.evaluate("[...document.querySelectorAll('.pv.on')].map(e=>[e.classList.contains('right'),e.querySelector('.pv-head').textContent])")
        check(f"{E}: колонтитул — над второй страницей, над первой страницей главы пусто", sorted(heads) == [[False, ''], [True, 'Первая глава']], heads)
        pg.keyboard.press('ArrowRight')
        check(f"{E}: → — лист загибается", waits(pg, "()=>!!ApolloLibrary._test.book().turn&&getComputedStyle(document.querySelector('.bk-flapw')).visibility==='visible'&&[...document.querySelectorAll('.pv')].some(e=>e.style.clipPath)"))
        check(f"{E}: → — следующий разворот (страницы 3–4)", lands(pg, (0, 2)) and pg.evaluate("[...document.querySelectorAll('.pv.on .pv-num')].map(e=>e.textContent).sort().join()") == '3,4')
        check(f"{E}: после хода слои загиба спрятаны", pg.evaluate("[...document.querySelectorAll('.bk-shade,.bk-flapw,.bk-gloss')].every(e=>getComputedStyle(e).visibility==='hidden')"))
        pg.keyboard.press('ArrowLeft')
        check(f"{E}: ← — назад на страницы 1–2", lands(pg, (0, 0)))
        bk = pg.locator('#lbRMain .bk').bounding_box()
        pg.mouse.move(bk['x'] + bk['width'] - 6, bk['y'] + bk['height'] - 50); pg.mouse.down()
        for k in range(1, 9): pg.mouse.move(bk['x'] + bk['width'] - 6 - k * bk['width'] * 0.08, bk['y'] + bk['height'] - 50 - k * 4); pg.wait_for_timeout(16)
        mid = waits(pg, "()=>{const t=ApolloLibrary._test.book().turn;return !!t&&t.ok===undefined}", 3000)
        pg.mouse.up()
        check(f"{E}: лист тянется мышью за край и переворачивается", mid and lands(pg, (0, 2)))
        pg.mouse.move(bk['x'] + bk['width'] - 6, bk['y'] + bk['height'] - 50); pg.mouse.down()
        for k in range(1, 5): pg.mouse.move(bk['x'] + bk['width'] - 6 - k * 12, bk['y'] + bk['height'] - 50); pg.wait_for_timeout(150)
        pg.mouse.up(); pg.wait_for_timeout(800)
        check(f"{E}: чуть потянул и отпустил — лист ложится обратно", at(pg) == [0, 2])
        pg.mouse.click(bk['x'] + bk['width'] * 0.75, bk['y'] + bk['height'] * 0.4); pg.wait_for_timeout(700)
        check(f"{E}: щелчок по тексту не листает (текст можно выделить)", at(pg) == [0, 2])
        pg.mouse.click(bk['x'] + bk['width'] - 8, bk['y'] + bk['height'] * 0.5)
        check(f"{E}: щелчок по полю правой страницы — дальше", lands(pg, (0, 4)))
        pg.mouse.click(bk['x'] - 30, bk['y'] + bk['height'] * 0.5)
        check(f"{E}: щелчок по столу слева — назад", lands(pg, (0, 2)))
        pg.mouse.move(bk['x'] + bk['width'] / 2, bk['y'] + bk['height'] / 2)
        for _ in range(6): pg.mouse.wheel(0, 30)
        check(f"{E}: прокрутка колёсиком — ровно один ход", lands(pg, (0, 4)) and (pg.wait_for_timeout(600) or at(pg) == [0, 4]))
        pg.keyboard.press('ArrowLeft'); lands(pg, (0, 2)); pg.keyboard.press('ArrowLeft'); lands(pg, (0, 0))
        xy = seek(pg, 'a[data-lib="go"]')
        check(f"{E}: ссылка на конец книги — на открытой странице", bool(xy), xy)
        pg.mouse.click(*xy)
        check(f"{E}: внутренняя ссылка ведёт в другую главу на страницу с нужным местом", waits(pg, "()=>ApolloLibrary._test.book().pos.s===1") and (at(pg) or True) and bool(pg.evaluate(ON_PAGE, '[data-lbx="end"]')), pg.inner_text('#lbRWhere'))
        pg.click('[data-lib="panel"][data-p="toc"]'); pg.wait_for_selector('#lbRPanel:not([hidden]) .lb-toc')
        check(f"{E}: оглавление из nav, текущая глава отмечена", pg.locator('.lb-toc button').all_inner_texts() == ['Первая глава', 'Вторая глава'] and pg.locator('.lb-toc button[aria-current]').inner_text() == 'Вторая глава')
        pg.click('.lb-toc button >> nth=0')
        check(f"{E}: оглавление открывает первую страницу главы", lands(pg, (0, 0)))
        pg.click('[data-lib="step"][data-s="1"]'); at(pg); pg.click('[data-lib="step"][data-s="1"]'); at(pg); pg.click('[data-lib="step"][data-s="1"]')
        check(f"{E}: кнопка «Дальше» листает — страницы 7–8", lands(pg, (0, 6)), pg.evaluate("ApolloLibrary._test.book().pos"))
        pg.click('[data-lib="mark"]'); pg.wait_for_timeout(200)
        pg.click('[data-lib="panel"][data-p="font"]'); pg.click('[data-lib="fs"][data-d="1"]'); pg.click('[data-lib="fs"][data-d="1"]'); pg.click('[data-lib="ff"][data-v="sans"]')
        check(f"{E}: шрифт крупнее и без засечек", pg.evaluate("getComputedStyle(document.querySelector('.pv.on .lb-text')).fontSize") == '21px' and pg.evaluate("document.querySelector('#lbReader').classList.contains('lb-sans')"))
        pg.wait_for_timeout(600); here = at(pg)
        check(f"{E}: крупный шрифт — страницы сверстались заново, место то же (глава 1, не начало)", here[0] == 0 and here[1] >= 2 and pg.evaluate("ApolloLibrary._test.book().counts.get(0)") > 0, here)
        pg.keyboard.press('Escape'); pg.wait_for_selector('#lbReader', state='hidden')
        pg.wait_for_function("()=>!document.querySelector('#lbReader[open]')&&location.hash==='#books'")
        pg.wait_for_function(f"()=>true", timeout=1000); pg.wait_for_timeout(2500)
        st = api.lib.items[it['id']]['state']
        check(f"{E}: Esc закрывает книгу, место (глава, доля) и закладка — в записях книги", st.get('ch') == 0 and st.get('f', 0) > 0.05 and st.get('chs') == 2 and len(st.get('marks', [])) == 1 and 0 < st.get('pct', 0) < 1, json.dumps(st, ensure_ascii=False)[:300])
        check(f"{E}: шрифт читалки — в настройках аккаунта", api.prefs.get('reader', {}).get('read') == {'fs': 21, 'ff': 'sans'}, api.prefs.get('reader'))
        check(f"{E}: на карточке — сколько прочитано", 'Прочитано' in pg.inner_text(f'#lb-st-{it["id"]}'))
        links_before = api.lib.links
        pg.click(f'[data-lib="open"][data-id="{it["id"]}"]'); pg.wait_for_selector('#lbReader[open] .lb-text h1'); pg.wait_for_timeout(400)
        check(f"{E}: повторно книга открывается с той же страницы и без скачивания", api.lib.links == links_before and at(pg) == here, (at(pg), here))
        pg.click('[data-lib="panel"][data-p="toc"]')
        check(f"{E}: закладка в списке", pg.locator('.lb-marks li').count() == 1)
        pg.go_back(); pg.wait_for_selector('#lbReader', state='hidden')
        check(f"{E}: «Назад» браузера закрывает книгу", pg.evaluate("location.hash") == '#books')

        # 2) FB2 в windows-1251: главы — секции, сноска ведёт в примечания
        add(pg, [TMP / 'povest.fb2'], wait_title='Повесть FB2')
        pg.wait_for_function("()=>!document.querySelector('[data-lib=\"cancel\"]')", timeout=15000)
        it2 = item(api, 'Повесть FB2')
        check(f"{E}: FB2 — название и автор из description", it2 and it2['author'] == 'Лев Толстой', it2 and it2['author'])
        pg.click(f'[data-lib="open"][data-id="{it2["id"]}"]'); pg.wait_for_selector('#lbReader[open] .pv.on .lb-text')
        check(f"{E}: FB2 — кириллица из cp1251, глава 1 из 4", 'Текст главы 1, абзац 0.' in pg.evaluate(SEEN) and waits(pg, "()=>document.querySelector('#lbRWhere').innerText.includes('глава 1 из 4')"), pg.inner_text('#lbRWhere'))
        xy = seek(pg, 'a[data-lib="go"]')
        check(f"{E}: FB2 — до сноски листается вперёд", bool(xy))
        pg.mouse.click(*xy)
        check(f"{E}: текст сноски — на открытой странице", waits(pg, "()=>(" + SEEN + ")().includes('Это текст сноски')"))
        check(f"{E}: сноска открывает «Примечания»", waits(pg, "()=>document.querySelector('#lbRWhere').innerText.includes('Примечания')"), pg.inner_text('#lbRWhere'))
        pg.click('[data-lib="close"]'); pg.wait_for_selector('#lbReader', state='hidden')

        # 3) TXT в cp1251: главы по строкам «Глава…»
        add(pg, [TMP / 'zametki.txt'], wait_title='zametki')
        pg.wait_for_function("()=>!document.querySelector('[data-lib=\"cancel\"]')", timeout=15000)
        it3 = item(api, 'zametki')
        pg.click(f'[data-lib="open"][data-id="{it3["id"]}"]'); pg.wait_for_selector('#lbReader[open] .pv.on .lb-text p')
        pg.click('[data-lib="panel"][data-p="toc"]')
        toc = pg.locator('.lb-toc button').all_inner_texts()
        check(f"{E}: TXT — главы «Начало», «Глава 1…», «Глава 2…», кириллица цела", toc == ['Начало', 'Глава 1. Название главы', 'Глава 2. Название главы'] and 'Несколько слов от автора.' in pg.evaluate(SEEN), toc)
        pg.click('[data-lib="close"]')

        # 4) PDF: pdf.js, страницы листаются разворотом, место — номер страницы
        add(pg, [TMP / 'slides.pdf'], wait_title='slides')
        pg.wait_for_function("()=>!document.querySelector('[data-lib=\"cancel\"]')", timeout=15000)
        it4 = item(api, 'slides')
        pg.click(f'[data-lib="open"][data-id="{it4["id"]}"]'); pg.wait_for_selector('#lbReader[open] .pv.on canvas[data-p="1"]', timeout=30000)
        check(f"{E}: PDF — страница нарисована, «Страница 1 из 3»", waits(pg, "()=>document.querySelector('#lbRWhere').innerText==='Страница 1 из 3'"), pg.inner_text('#lbRWhere'))
        check(f"{E}: PDF — разворот: страницы 1 и 2", pg.evaluate("[...document.querySelectorAll('.pv.on canvas')].map(c=>c.dataset.p).sort().join()") == '1,2')
        drawn = pg.evaluate("(()=>{const c=document.querySelector('.pv.on canvas[data-p=\"1\"]');const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let dark=0;for(let i=0;i<d.length;i+=4)if(d[i]<100&&d[i+1]<100)dark++;return dark})()")
        check(f"{E}: на странице PDF есть текст и рисунок", drawn > 200, drawn)
        pg.screenshot(path=str(SHOTS / 'library_pdf.png'))
        pg.click('[data-lib="step"][data-s="1"]')
        check(f"{E}: PDF — «Дальше»: страница 3, справа пусто, «Страница 3 из 3»", lands(pg, (0, 2)) and waits(pg, "()=>document.querySelector('#lbRWhere').innerText==='Страница 3 из 3'")
              and pg.evaluate("(b=>b.roles.R.blank&&b.roles.L.cv.dataset.p==='3')(ApolloLibrary._test.book())"), pg.inner_text('#lbRWhere'))
        pg.click('[data-lib="step"][data-s="1"]')
        check(f"{E}: PDF — дальше некуда: так и говорит", waits(pg, "()=>document.body.innerText.includes('Это последняя страница.')") and at(pg) == [0, 2])
        pg.click('[data-lib="zoom"][data-z="1"]')
        check(f"{E}: PDF — крупнее: страницу можно двигать, листание мышью выключено", waits(pg, "()=>{const b=ApolloLibrary._test.book();return b.pan&&!b.turn&&b.visible().some(l=>l.box.scrollWidth>l.box.clientWidth+20)}"))
        pg.click('[data-lib="zoom"][data-z="-1"]')
        check(f"{E}: PDF — обратно к целой странице", waits(pg, "()=>{const b=ApolloLibrary._test.book();return !b.pan&&b.visible().every(l=>l.box.scrollWidth<=l.box.clientWidth+1)}"))
        pg.click('[data-lib="close"]'); pg.wait_for_timeout(1500)
        check(f"{E}: PDF — место: страница 3 из 3", api.lib.items[it4['id']]['state'].get('page') == 3 and api.lib.items[it4['id']]['state'].get('pages') == 3, api.lib.items[it4['id']]['state'])

        # 5) аудиокнига из двух файлов: порядок по имени, длительность, плеер, главы, скорость, мини-плеер
        add(pg, sorted(AUD.iterdir(), reverse=True), wait_title='Сказка')
        pg.wait_for_function("()=>!document.querySelector('[data-lib=\"cancel\"]')", timeout=15000)
        it5 = item(api, 'Сказка'); fs = [api.lib.files[f] for f in it5['files']]
        check(f"{E}: аудиокнига — главы по порядку имён и с длительностью", [f['name'] for f in fs] == ['Сказка 01.wav', 'Сказка 02.wav'] and all(abs(f['seconds'] - 3) < 0.3 for f in fs), [(f['name'], f['seconds']) for f in fs])
        check(f"{E}: на карточке — «Аудиокнига · 2 главы»", 'Аудиокнига · 2 главы' in pg.inner_text(f'#lb-it-{it5["id"]}'))
        pg.click(f'[data-lib="open"][data-id="{it5["id"]}"]'); pg.wait_for_selector('#lbPlayer[open]')
        pg.wait_for_function("()=>ApolloLibrary.playing()?.playing&&ApolloLibrary._test.A.el.currentTime>0.3", timeout=15000)
        check(f"{E}: плеер играет первую главу (Range-ответ подменного API)", pg.evaluate("ApolloLibrary.playing().track") == 0)
        pg.click('#lbRateBtn')
        check(f"{E}: скорость 1,25×", pg.inner_text('#lbRateBtn') == '1,25×' and pg.evaluate("ApolloLibrary._test.A.el.playbackRate") == 1.25)
        pg.click('[data-lib="jump"][data-s="30"] >> nth=0')
        pg.wait_for_function("()=>ApolloLibrary.playing()?.track===1", timeout=10000)
        check(f"{E}: +30 с в конце главы — следующая глава, скорость сохранилась", pg.evaluate("ApolloLibrary._test.A.el.playbackRate") == 1.25)
        pg.click('[data-lib="amark"]')
        pg.click('[data-lib="pclose"]'); pg.wait_for_selector('#lbPlayer', state='hidden')
        check(f"{E}: свёрнутый плеер — мини-плеер внизу", pg.is_visible('#lbMini'))
        pg.evaluate("location.hash='#today'"); pg.wait_for_selector('.quest'); pg.wait_for_timeout(300)
        check(f"{E}: мини-плеер остаётся на странице курса", pg.is_visible('#lbMini') and 'Сказка' in pg.inner_text('#lbMini'))
        mini, fab = pg.locator('#lbMini').bounding_box(), pg.locator('.focus-fab').bounding_box()
        check(f"{E}: мини-плеер не под кружком фокус-блока", not fab or mini['x'] + mini['width'] <= fab['x'] + 4 or mini['y'] + mini['height'] <= fab['y'], (mini, fab))
        pg.click('#lbMini [data-lib="toggle"]'); pg.wait_for_function("()=>!ApolloLibrary.playing().playing"); pg.wait_for_timeout(1500)
        st5 = api.lib.items[it5['id']]['state']
        check(f"{E}: пауза — место (глава 2, секунда), скорость и закладка в записях", st5.get('track') == 1 and st5.get('rate') == 1.25 and len(st5.get('marks', [])) == 1, json.dumps(st5, ensure_ascii=False)[:300])
        pg.click('#lbMini [data-lib="stop"]'); pg.wait_for_selector('#lbMini', state='hidden')

        # 6) большой файл: три части по 2 МБ, ход загрузки
        pg.evaluate("location.hash='#books'"); pg.wait_for_selector('#lbPage')
        add(pg, [big])
        pg.wait_for_function("()=>!document.querySelector('[data-lib=\"cancel\"]')", timeout=30000)
        f6 = api.lib.files[item(api, 'big')['files'][0]]
        check(f"{E}: файл 5 МБ — три части, байты совпадают", f6['chunks'] == 3 and f6['complete'] and api.lib.data(f6['id']) == big.read_bytes())

        # 7) место кончилось: окно говорит, книга не добавляется
        api.lib.quota = api.lib.used('reader') + 1000; pg.evaluate("ApolloLibrary._test.L.quota=%d" % api.lib.quota)
        pg.click('#lbPage [data-lib="add"]'); pg.set_input_files('#lbFiles', [str(TMP / 'slides.pdf'), ])
        pg.wait_for_selector('#lbAdd .note.warn')
        check(f"{E}: не хватает места — понятное сообщение, кнопка выключена", 'Не хватает места' in pg.inner_text('#lbAdd .note') and pg.is_disabled('#lbAdd [data-lib="create"]'))
        pg.set_input_files('#lbFiles', [str(TMP / 'book.epub'), str(TMP / 'slides.pdf')])
        check(f"{E}: две книги сразу — нельзя", 'Книга — один файл' in pg.inner_text('#lbAdd .note'))
        pg.click('#lbAdd [data-close="lbAdd"]'); api.lib.quota = 50 * 1024 * 1024; pg.evaluate("ApolloLibrary._test.L.quota=%d" % api.lib.quota)

        # 8) фильтры, поиск, правка, удаление
        pg.click('[data-lib="kind"][data-k="audio"]')
        check(f"{E}: фильтр «Аудиокниги»", pg.locator('#lbGrid .lb-item').count() == 1)
        pg.click('[data-lib="kind"][data-k="all"]'); pg.fill('#lbQ', 'толст')
        check(f"{E}: поиск по автору", pg.locator('#lbGrid .lb-item').count() == 1 and 'Повесть FB2' in pg.inner_text('#lbGrid'))
        pg.fill('#lbQ', ''); pg.select_option('#lbCourse', 'english')
        check(f"{E}: фильтр по курсу", pg.locator('#lbGrid .lb-item').count() == 1 and 'Тестовая книга EPUB' in pg.inner_text('#lbGrid'))
        pg.select_option('#lbCourse', 'all')
        pg.click(f'[data-lib="edit"][data-id="{it3["id"]}"]'); pg.wait_for_selector('#lbEdit[open]')
        pg.fill('#lbETitle', 'Заметки'); pg.fill('#lbEAuthor', 'Я'); pg.select_option('#lbECourse', 'python'); pg.click('#lbEdit [data-lib="save"]'); pg.wait_for_selector('#lbEdit', state='hidden')
        check(f"{E}: правка названия, автора и курса", api.lib.items[it3['id']]['title'] == 'Заметки' and api.lib.items[it3['id']]['course'] == 'python' and 'Заметки' in pg.inner_text('#lbGrid'))
        pg.click(f'[data-lib="edit"][data-id="{it3["id"]}"]'); pg.click('#lbEdit [data-lib="delete"]'); pg.click('#confirmDialog [data-confirm="yes"]')
        pg.wait_for_function(f"()=>!document.querySelector('#lb-it-{it3['id']}')")
        check(f"{E}: удаление книги", it3['id'] not in api.lib.items)

        # 9) никаких слов про устройство и базу; доступность; «Мои курсы» и карточка аккаунта
        txt = pg.evaluate("document.body.innerText")
        check(f"{E}: на странице нет слов про устройство и базу", not FORBIDDEN.search(txt), FORBIDDEN.search(txt))
        unnamed = pg.evaluate("[...document.querySelectorAll('#lbPage button,#lbPage input,#lbPage select')].filter(e=>!(e.getAttribute('aria-label')||e.innerText.trim()||e.labels?.[0]?.innerText.trim())).length")
        check(f"{E}: у кнопок и полей есть названия", unnamed == 0, unnamed)
        pg.screenshot(path=str(SHOTS / 'library_desk.png'), full_page=True)
        order = pg.evaluate("[...document.querySelectorAll('#lbGrid .lb-item')].map(e=>e.id)")
        want = pg.evaluate("[...ApolloLibrary._test.L.items].map(x=>[x.state?.at||Date.parse(x.created_at)||0,'lb-it-'+x.id]).sort((a,b)=>b[0]-a[0]).map(x=>x[1])")
        check(f"{E}: сверху библиотеки — то, что открывали или добавили последним", len(order) >= 2 and order == want, (order, want))
        pg.evaluate("location.hash='#courses'"); pg.wait_for_selector('.course-card')
        check(f"{E}: на «Моих курсах» по-прежнему нет книг", pg.locator('#view [data-lib], #view .lb-item').count() == 0)
        pg.click('[data-action="account"]'); pg.wait_for_selector('#accountDialog[open]')
        check(f"{E}: в карточке аккаунта — строка библиотеки", '3 книги, 2 аудиокниги' in pg.inner_text('#accountDialog') or 'книг' in pg.inner_text('#accountDialog'), pg.inner_text('#accountDialog')[:400])
        pg.keyboard.press('Escape')
        check(f"{E}: нет ошибок JS", not errs, errs[:3]); c.close()

        # 10) телефон и тёмная тема: та же библиотека, другой аккаунт видит свою
        c = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True, color_scheme='dark', service_workers='block')
        import secrets
        tok = 'pbq_' + secrets.token_hex(6); api.sessions[tok] = 'reader'
        c.add_init_script(f"window.PBQ_API_URL='https://api.test';localStorage.setItem('dinmukhamad_python_roadmap_44_v1_auth',JSON.stringify({{token:'{tok}',login:'reader'}}))")
        for pat in ("**://*.onrender.com/**", "**://fonts.googleapis.com/**", "**://fonts.gstatic.com/**", "**://cdn.jsdelivr.net/**"): c.route(pat, lambda r: r.abort())
        c.route("https://api.test/**", api.handle)
        pg = c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.goto(URL + '#books'); pg.wait_for_selector('#lbGrid .lb-item')
        over = pg.evaluate("document.documentElement.scrollWidth>innerWidth+1")
        check(f"{E} телефон: библиотека без вылезания за экран", not over)
        pg.screenshot(path=str(SHOTS / 'library_phone.png'), full_page=True)
        pg.click(f'[data-lib="open"][data-id="{it5["id"]}"]'); pg.wait_for_selector('#lbPlayer[open]')
        pg.wait_for_function("()=>ApolloLibrary.playing()?.track===1", timeout=10000)
        check(f"{E} телефон: аудиокнига продолжается со второй главы", True)
        pg.wait_for_timeout(500); pg.screenshot(path=str(SHOTS / 'library_phone_player.png'))
        pg.click('[data-lib="pclose"]'); pg.wait_for_selector('#lbMini', state='visible')
        dock = pg.evaluate("[...document.querySelectorAll('#dock .tab')].map(t=>[t.dataset.view,t.getAttribute('aria-current')])")
        check(f"{E} телефон: внизу два раздела, открыта «Библиотека»", pg.is_visible('#dock') and dock == [['courses', None], ['books', 'page']], dock)
        gap = pg.evaluate("document.querySelector('#dock').getBoundingClientRect().top-document.querySelector('#lbMini').getBoundingClientRect().bottom")
        check(f"{E} телефон: мини-плеер над нижней панелью", gap >= 0, gap)
        pg.click('#dock [data-view="courses"]'); pg.wait_for_selector('.course-card')
        check(f"{E} телефон: «Мои курсы» — из нижней панели, плеер играет дальше", pg.is_visible('#lbMini') and pg.locator('#dock [data-view="courses"][aria-current="page"]').count() == 1)
        pg.screenshot(path=str(SHOTS / 'library_phone_courses.png'))
        pg.click('#dock [data-view="books"]'); pg.wait_for_selector('#lbGrid .lb-item')
        pg.click(f'[data-lib="open"][data-id="{it["id"]}"]'); pg.wait_for_selector('#lbReader[open] .pv.on .lb-text')
        ph = at(pg); one = pg.evaluate("(b=>[b.spread,b.visible().length])(ApolloLibrary._test.book())")
        check(f"{E} телефон: одна страница на экран, книга открылась там же (глава 1, не начало)", one == [False, 1] and ph[0] == 0 and ph[1] > 0, (one, ph))
        box = pg.locator('#lbRMain .bk').bounding_box()
        pg.touchscreen.tap(box['x'] + box['width'] * 0.9, box['y'] + box['height'] * 0.5)
        check(f"{E} телефон: касание справа — следующая страница", lands(pg, (0, ph[1] + 1)))
        pg.touchscreen.tap(box['x'] + box['width'] * 0.1, box['y'] + box['height'] * 0.5)
        check(f"{E} телефон: касание слева — назад", lands(pg, tuple(ph)))
        pg.touchscreen.tap(box['x'] + box['width'] * 0.5, box['y'] + box['height'] * 0.5); pg.wait_for_timeout(700)
        check(f"{E} телефон: касание посередине не листает", at(pg) == ph)
        cdp = c.new_cdp_session(pg)
        def touch(kind, pts): cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [{'x': x, 'y': y} for x, y in pts]})
        x0, y0 = box['x'] + box['width'] * 0.8, box['y'] + box['height'] * 0.6
        touch('touchStart', [(x0, y0)])
        for k in range(1, 9): touch('touchMove', [(x0 - k * 30, y0 - k * 3)]); pg.wait_for_timeout(16)
        swiping = pg.evaluate("(b=>!!b.turn)(ApolloLibrary._test.book())")
        touch('touchEnd', [])
        check(f"{E} телефон: свайп тянет лист и переворачивает страницу", swiping and lands(pg, (0, ph[1] + 1)))
        check(f"{E} телефон: страница не вылезает за экран", pg.evaluate("document.documentElement.scrollWidth<=innerWidth+1&&document.querySelector('#lbRMain').scrollWidth<=document.querySelector('#lbRMain').clientWidth+1"))
        check(f"{E} телефон: мини-плеер прячется, пока открыта книга", not pg.is_visible('#lbMini'))
        pg.screenshot(path=str(SHOTS / 'library_phone_reader.png'))
        check(f"{E} телефон: нет ошибок JS", not errs, errs[:3]); c.close()
        b.close()

print(f"\n{sum(res)}/{len(res)} passed")
sys.exit(0 if all(res) else 1)
