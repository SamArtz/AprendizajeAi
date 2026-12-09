// Uso: node scripts/preparar-bedrock.mjs documento.pdf directorio-nuevo [max-bytes]
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

import { DEFAULT_MAX_BYTES, fragmentArticle } from './fragmentar-bedrock.mjs';

const [pdf, output, byteLimit] = process.argv.slice(2);
const maxBytes = byteLimit === undefined ? DEFAULT_MAX_BYTES : Number(byteLimit);
if (!Number.isSafeInteger(maxBytes) || maxBytes < 256) throw new Error('El límite debe ser un entero de al menos 256 bytes.');
if (!pdf || !output) throw new Error('Indica el PDF y un directorio de salida nuevo.');
const document = basename(pdf);
const pages = execFileSync('pdftotext', ['-layout', pdf, '-'], {
  encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
}).split('\f');
const articles = [];
let article;
for (const [page, text] of pages.entries()) {
  const lines = text.replace(/(\bArt(?:[íi]culo)?\.?[ \t]*)\n[ \t]*(?=\d+\s*[.\-–—:])/giu, '$1 ').split('\n');
  for (const line of lines) {
    if (/^\s*$/.test(line)) {
      article?.lines.push({ text: '', page: page + 1 });
      continue;
    }
    const heading = line.match(/^\s*Art(?:[íi]culo)?\.?\s*(\d+(?:\s*[-–]\s*[A-Z])?)(?:\s*\.)?\s*(?:[-–—:]|\.(?=\s|$))\s*(.*)$/iu);
    if (heading) {
      const number = heading[1].replace(/\s/g, '').replace('–', '-').toUpperCase();
      article = { number, lines: [{ text: heading[2], page: page + 1 }], startPage: page + 1 };
      articles.push(article);
    } else if (article) {
      article.lines.push({ text: line.trim(), page: page + 1 });
    }
  }
}
const counts = new Map();
const prepared = articles.map(entry => {
  const occurrence = (counts.get(entry.number) ?? 0) + 1;
  counts.set(entry.number, occurrence);
  return { ...entry, occurrence, fragments: fragmentArticle(entry.number, entry.lines, maxBytes) };
});
if (!prepared.length || prepared.some(entry => !entry.fragments.length)) {
  throw new Error('Extracción incompleta. Revisa el PDF o aplica OCR antes de indexarlo.');
}
mkdirSync(output);
for (const [i, entry] of prepared.entries()) {
  for (const [index, fragment] of entry.fragments.entries()) {
    const part = index + 1;
    const suffix = part === 1 ? '' : `-parte-${part}`;
    const path = join(output, `${String(i + 1).padStart(5, '0')}-art-${entry.number}${suffix}.txt`);
    writeFileSync(path, fragment.text, { flag: 'wx' });
    writeFileSync(path + '.metadata.json', JSON.stringify({
      metadataAttributes: {
        documento: document, articulo: entry.number, paginas: fragment.pages.join(','),
        secuencia: i + 1, parte: part, total_partes: entry.fragments.length,
        ocurrencia_articulo: entry.occurrence, pagina_inicio_articulo: entry.startPage,
      },
    }), { flag: 'wx' });
  }
}
const total = prepared.reduce((sum, entry) => sum + entry.fragments.length, 0);
console.log(`${prepared.length} artículos, ${total} fragmentos (máximo ${maxBytes} bytes).`);
for (const [number, count] of counts) {
  if (count > 1) console.warn(`Artículo ${number}: ${count} apariciones. Revisa la procedencia antes de sincronizar.`);
}
