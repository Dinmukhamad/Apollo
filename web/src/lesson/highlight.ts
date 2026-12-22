import bash from 'highlight.js/lib/languages/bash';
import css from 'highlight.js/lib/languages/css';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import plaintext from 'highlight.js/lib/languages/plaintext';
import python from 'highlight.js/lib/languages/python';
import sql from 'highlight.js/lib/languages/sql';
import html from 'highlight.js/lib/languages/xml';
import { createLowlight } from 'lowlight';

/* Имена языков — те же, что принимает сервер (server/blocks.py, CodeAttrs). */
export const lowlight = createLowlight({ bash, css, html, javascript, json, plaintext, python, sql });
