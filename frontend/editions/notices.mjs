// Include dependency licenses in the offline file, alongside the source component notices.
import { readFileSync, readdirSync, existsSync } from 'node:fs';

export function notices() {
  const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
  const byText = new Map();
  for (const dir of Object.keys(JSON.parse(read('package-lock.json')).packages)) {
    if (!dir || !existsSync(new URL(dir, import.meta.url))) continue;
    for (const file of readdirSync(new URL(dir, import.meta.url), {withFileTypes:true})) {
      if (!file.isFile() || !/^(licen[cs]e|notice|ofl)(\.|$)/i.test(file.name)) continue;
      const text = read(dir + '/' + file.name).trim();
      if (!byText.has(text)) byText.set(text, new Set());
      byText.get(text).add(dir.split('node_modules/').at(-1));
    }
  }
  const credits = [read('NOTICES.txt'), ...Array.from(byText, ([text, packages]) =>
    Array.from(packages).join(', ') + '\n\n' + text)].join('\n\n');
  return '<template id="open-source-licenses">' +
    credits.replaceAll('&', '&amp;').replaceAll('<', '&lt;') + '</template>';
}
