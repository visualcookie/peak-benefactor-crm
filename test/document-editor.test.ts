// The round trip of a document's Markdown through the visual editor (Crepe), in jsdom.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { JSDOM } from 'jsdom';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  pretendToBeVisual: true,
  url: 'http://localhost/',
});
const g = globalThis as Record<string, unknown>;
const win = dom.window as unknown as Record<string, unknown>;
// Every DOM name that Node lacks; the event and abort classes from jsdom too, which checks that an event listener's
// signal is one of its own.
for (const key of Object.getOwnPropertyNames(dom.window)) {
  if (!(key in g)) g[key] = win[key];
}
for (const key of ['AbortController', 'AbortSignal', 'Event', 'EventTarget', 'CustomEvent']) g[key] = win[key];
// jsdom has no layout: the link tooltip measures a range.
const range = (dom.window as unknown as { Range: { prototype: Record<string, unknown> } }).Range.prototype;
range.getClientRects ??= () => [];
range.getBoundingClientRect ??= () => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 });
class NoObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
g.IntersectionObserver ??= NoObserver;
g.ResizeObserver ??= NoObserver;

// Loaded after the DOM is there.
type EditorModule = typeof import('../web/src/lib/documentEditor.ts');
let editorModule: EditorModule;
before(async () => {
  editorModule = await import('../web/src/lib/documentEditor.ts');
});
after(() => dom.window.close());

/** The NDA as the init migration seeds it. */
function seededNda(): string {
  const sql = readFileSync(new URL('../drizzle/0000_init.sql', import.meta.url), 'utf8');
  const match = sql.match(/replace\('((?:[^']|'')*)', char\(13\)/);
  assert.ok(match, 'NDA text in 0000_init.sql');
  return match[1].replaceAll("''", "'").replace(/\r/g, '');
}

const sample = [
  '# Verhaltenskodex',
  '',
  'Hallo **{{name}}**, willkommen.',
  'Zweite Zeile im selben Absatz.',
  '',
  '| Bereich | Regel |',
  '| --- | --- |',
  '| Kunden | Freundlich |',
  '| Preise | ~~verhandelbar~~ fest |',
  '',
  '- [ ] Gelesen',
  '- [x] Verstanden',
  '',
  '* Punkt eins',
  '* Punkt zwei',
  '',
  '1. Erstens',
  '2. Zweitens',
  '',
  '> Ein Zitat mit `Code` und einem [Link](https://example.com).',
  '',
  '---',
  '',
  'Ende, {{name}}.',
  '',
].join('\n');

const html = (markdown: string) =>
  renderToStaticMarkup(createElement(ReactMarkdown, { skipHtml: true, remarkPlugins: [remarkGfm] }, markdown));

async function withEditor(markdown: string, fn: (editor: Editor) => void | Promise<void>) {
  const root = document.createElement('div');
  document.body.append(root);
  const editor = editorModule.createDocumentEditor({ root, markdown });
  await editor.create();
  try {
    await fn(editor);
  } finally {
    await editor.destroy();
    root.remove();
  }
}

type Editor = ReturnType<EditorModule['createDocumentEditor']>;

/** Types `text` right after the first `needle` in the document, as a user would. */
async function typeAfter(editor: Editor, needle: string, text: string) {
  const { editorViewCtx } = await import('@milkdown/kit/core');
  editor.editor.action((ctx) => {
    const view = ctx.get(editorViewCtx);
    let at = -1;
    view.state.doc.descendants((node, pos) => {
      if (at >= 0 || !node.isText) return at < 0;
      const i = node.text?.indexOf(needle) ?? -1;
      if (i >= 0) at = pos + i + needle.length;
      return false;
    });
    assert.ok(at >= 0, `"${needle}" in the document`);
    view.dispatch(view.state.tr.insertText(text, at));
  });
}

async function deleteAfter(editor: Editor, needle: string, length: number) {
  const { editorViewCtx } = await import('@milkdown/kit/core');
  editor.editor.action((ctx) => {
    const view = ctx.get(editorViewCtx);
    let at = -1;
    view.state.doc.descendants((node, pos) => {
      if (at >= 0 || !node.isText) return at < 0;
      const i = node.text?.indexOf(needle) ?? -1;
      if (i >= 0) at = pos + i + needle.length;
      return false;
    });
    view.dispatch(view.state.tr.delete(at, at + length));
  });
}

test('the seeded NDA comes back from the editor unchanged', async () => {
  const nda = seededNda();
  assert.ok(nda.includes('**{{name}}**'));
  await withEditor(nda, (editor) => assert.equal(editor.getMarkdown(), nda));
});

test('an edit in the NDA rewrites only that block: the rest, {{name}} included, stays as it was', async () => {
  const nda = seededNda();
  const last = 'Die Zustimmung wird mit Datum gespeichert.';
  await withEditor(nda, async (editor) => {
    await typeAfter(editor, last, ' Ergänzt.');
    assert.equal(editor.getMarkdown(), nda.replace(last, `${last} Ergänzt.`));
  });
});

test('a sample with table, task list, strike and {{name}} survives unchanged and after edits', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const editor = editorModule.createDocumentEditor({ root, markdown: sample });
  await editor.create();
  try {
    assert.equal(editor.getMarkdown(), sample);

    // Typed and taken back again: the text is the loaded one, nothing counts as changed.
    await typeAfter(editor, 'willkommen', 'X');
    assert.notEqual(editor.getMarkdown(), sample);
    await deleteAfter(editor, 'willkommen', 1);
    assert.equal(editor.getMarkdown(), sample);

    // Edits in the paragraph with {{name}}, in the table and in the task list: written anew, rendered the same.
    await typeAfter(editor, 'willkommen', ' im Team');
    await typeAfter(editor, 'Freundlich', ' und ehrlich');
    await typeAfter(editor, 'Gelesen', ' und bestätigt');
    const out = editor.getMarkdown();
    assert.ok(out.includes('**{{name}}**'), out);
    assert.ok(out.includes('Ende, {{name}}.'), out);
    assert.ok(!out.includes('\\{'), out);
    const expected = sample
      .replace('willkommen', 'willkommen im Team')
      .replace('Freundlich', 'Freundlich und ehrlich')
      .replace('Gelesen', 'Gelesen und bestätigt');
    assert.equal(html(out), html(expected));
    assert.ok(html(out).includes('<table>') && html(out).includes('type="checkbox"') && html(out).includes('<del>'));
  } finally {
    await editor.destroy();
    root.remove();
  }
});

test('"Name einfügen" puts {{name}} at the cursor, unescaped', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const editor = editorModule.createDocumentEditor({ root, markdown: 'Hallo\n' });
  await editor.create();
  try {
    const { editorViewCtx } = await import('@milkdown/kit/core');
    const { TextSelection } = await import('@milkdown/kit/prose/state');
    editor.editor.action((ctx) => {
      const view = ctx.get(editorViewCtx);
      view.dispatch(view.state.tr.setSelection(TextSelection.atEnd(view.state.doc)));
      editorModule.insertNameAt(ctx);
    });
    assert.equal(editor.getMarkdown().trim(), 'Hallo{{name}}');
  } finally {
    await editor.destroy();
    root.remove();
  }
});

test('raw HTML, a picture and a javascript: link load, survive unedited and stay harmless for the reader', async () => {
  const risky = [
    '<div onclick="alert(1)">Kasten</div>',
    '',
    'Bild: ![Logo](https://example.com/logo.png)',
    '',
    'Ein [böser Link](javascript:alert(1)) und <b>fett</b>.',
    '',
    'Fußnote[^1].',
    '',
    '[^1]: Text',
    '',
  ].join('\n');
  await withEditor(risky, async (editor) => {
    assert.equal(editor.getMarkdown(), risky);
    // Written anew after an edit in every block, too.
    await typeAfter(editor, 'Kasten', '!');
    await typeAfter(editor, 'Bild:', ' ');
    await typeAfter(editor, 'Ein ', 'X');
    const out = editor.getMarkdown();
    const rendered = html(out);
    // No real tag, picture or script link; the HTML may stay as visible (escaped) text.
    assert.ok(!/<script|<div|<b>|<img|href="javascript:/i.test(rendered), rendered);
    assert.ok(rendered.includes('Kasten'), rendered);
  });
});
