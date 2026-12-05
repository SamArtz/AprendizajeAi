// Uso: node scripts/preparar-bedrock.mjs documento.pdf directorio-nuevo
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const [pdf, output] = process.argv.slice(2);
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
      article?.lines.push('');
      continue;
    }
    const heading = line.match(/^\s*Art(?:[íi]culo)?\.?\s*(\d+(?:\s*[-–]\s*[A-Z])?)(?:\s*\.)?\s*(?:[-–—:]|\.(?=\s|$))\s*(.*)$/iu);
    if (heading) {
      const number = heading[1].replace(/\s/g, '').replace('–', '-').toUpperCase();
      article = { number, lines: [`Artículo ${number}. ${heading[2]}`], pages: new Set([page + 1]) };
      articles.push(article);
    } else if (article) {
      article.lines.push(line.trim());
      article.pages.add(page + 1);
    }
  }
}
if (!articles.length || articles.some(entry => !entry.lines.join(' ').replace(/^Artículo [^.]+\.\s*/, '').trim())) {
  throw new Error('Extracción incompleta. Revisa el PDF o aplica OCR antes de indexarlo.');
}
mkdirSync(output);
for (const [i, entry] of articles.entries()) {
  const path = join(output, `${String(i + 1).padStart(5, '0')}-art-${entry.number}.txt`);
  writeFileSync(path, entry.lines.join('\n').trim() + '\n', { flag: 'wx' });
  writeFileSync(path + '.metadata.json', JSON.stringify({
    metadataAttributes: { documento: document, articulo: entry.number, paginas: [...entry.pages].join(','), secuencia: i + 1 },
  }), { flag: 'wx' });
}
console.log(`${articles.length} artículos detectados. Revisa la secuencia y el texto antes de sincronizar.`);
