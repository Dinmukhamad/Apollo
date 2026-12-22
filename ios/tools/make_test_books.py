"""Small books for the reader self-test in the simulator: an EPUB (zipped, deflate), an FB2 and a TXT.
Usage: python3 ios/tools/make_test_books.py <folder>"""
import sys
import zipfile
from pathlib import Path

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
para = "The quick brown fox jumps over the lazy dog. " * 40

with zipfile.ZipFile(out / "test.epub", "w") as z:
    z.writestr("mimetype", "application/epub+zip", compress_type=zipfile.ZIP_STORED)
    z.writestr("META-INF/container.xml", '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">'
               '<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
               compress_type=zipfile.ZIP_DEFLATED)
    z.writestr("OEBPS/content.opf", '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">'
               '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">t</dc:identifier><dc:title>Test EPUB</dc:title>'
               '<dc:creator>Apollo Tester</dc:creator><dc:language>en</dc:language></metadata><manifest>'
               '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'
               '<item id="c1" href="text/c1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="text/c2.xhtml" media-type="application/xhtml+xml"/>'
               '</manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>', compress_type=zipfile.ZIP_DEFLATED)
    z.writestr("OEBPS/nav.xhtml", '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body>'
               '<nav epub:type="toc"><ol><li><a href="text/c1.xhtml">First chapter</a></li><li><a href="text/c2.xhtml#s2">Second chapter</a></li></ol></nav></body></html>',
               compress_type=zipfile.ZIP_DEFLATED)
    for k in (1, 2):
        z.writestr(f"OEBPS/text/c{k}.xhtml", f'<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><body><h1 id="s{k}">Chapter {k}</h1>'
                   + "".join(f"<p>{para}</p>" for _ in range(6)) + '<script>alert(1)</script></body></html>', compress_type=zipfile.ZIP_DEFLATED)

(out / "test.fb2").write_text('<?xml version="1.0" encoding="utf-8"?><FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" '
    'xmlns:l="http://www.w3.org/1999/xlink"><description><title-info><author><first-name>Иван</first-name><last-name>Тестов</last-name></author>'
    '<book-title>Тестовая книга</book-title><lang>ru</lang></title-info></description><body>'
    + "".join(f'<section><title><p>Глава {k}</p></title>' + "".join(f"<p>Текст главы {k}. {para}</p>" for _ in range(5)) + '</section>' for k in (1, 2, 3))
    + '</body></FictionBook>', encoding="utf-8")

(out / "test.txt").write_text("\n\n".join(f"Глава {k}\n\n" + "\n\n".join(para for _ in range(8)) for k in (1, 2)), encoding="utf-8")
print("test books in", out)
