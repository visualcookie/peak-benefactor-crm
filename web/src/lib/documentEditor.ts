// The visual Markdown editor of a document (Milkdown Crepe), without React and without CSS, so that the
// round trip of a text through it can be tested in Node (test/document-editor.test.ts, with jsdom).
import { CrepeBuilder, type CrepeLocale } from '@milkdown/crepe/builder';
import { blockEdit } from '@milkdown/crepe/feature/block-edit';
import { cursor } from '@milkdown/crepe/feature/cursor';
import { linkTooltip } from '@milkdown/crepe/feature/link-tooltip';
import { listItem } from '@milkdown/crepe/feature/list-item';
import { placeholder } from '@milkdown/crepe/feature/placeholder';
import { table } from '@milkdown/crepe/feature/table';
import { toolbar } from '@milkdown/crepe/feature/toolbar';
import { topBar } from '@milkdown/crepe/feature/top-bar';
import { commandsCtx, editorViewCtx } from '@milkdown/kit/core';
import type { Ctx } from '@milkdown/kit/ctx';
import { clearTextInCurrentBlockCommand } from '@milkdown/kit/preset/commonmark';
import { NAME_PLACEHOLDER } from '../../../src/domain/rules.ts';

/** Crepe's visible texts in German (the AI, MDX, frontmatter, footnote and image texts are not used here). */
export const germanLocale: Partial<CrepeLocale> = {
  'common.confirm': 'Übernehmen',
  'placeholder.text': 'Text schreiben oder „/“ für Befehle …',
  'format.bold': 'Fett',
  'format.italic': 'Kursiv',
  'format.strikethrough': 'Durchgestrichen',
  'format.inlineCode': 'Code',
  'format.link': 'Link',
  'block.paragraph': 'Text',
  'block.heading1': 'Überschrift 1',
  'block.heading2': 'Überschrift 2',
  'block.heading3': 'Überschrift 3',
  'block.heading4': 'Überschrift 4',
  'block.quote': 'Zitat',
  'block.divider': 'Trennlinie',
  'block.bulletList': 'Aufzählung',
  'block.orderedList': 'Nummerierte Liste',
  'block.taskList': 'Checkliste',
  'block.table': 'Tabelle',
  'block.codeBlock': 'Codeblock',
  'slashMenu.textGroup': 'Text',
  'slashMenu.listGroup': 'Listen',
  'slashMenu.advancedGroup': 'Weitere',
  'slashMenu.text': 'Text',
  'slashMenu.bulletList': 'Aufzählung',
  'slashMenu.orderedList': 'Nummerierte Liste',
  'slashMenu.taskList': 'Checkliste',
  'slashMenu.codeBlock': 'Codeblock',
  'blockHandle.add': 'Block hinzufügen',
  'link.placeholder': 'Link einfügen …',
  'link.copy': 'Link kopieren',
  'link.edit': 'Link bearbeiten',
  'link.remove': 'Link entfernen',
  'code.copy': 'Kopieren',
  'table.addRow': 'Zeile hinzufügen',
  'table.addColumn': 'Spalte hinzufügen',
  'table.deleteRow': 'Zeile löschen',
  'table.deleteColumn': 'Spalte löschen',
  'table.alignLeft': 'Spalte linksbündig',
  'table.alignCenter': 'Spalte zentriert',
  'table.alignRight': 'Spalte rechtsbündig',
};

/** Label of the item that inserts the reader's name. */
export const INSERT_NAME_LABEL = 'Name einfügen';

// A person (Material Symbols "person", filled like Crepe's own icons: its CSS sets the fill).
const personIcon =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24"><path d="M12 12q-1.65 ' +
  '0-2.825-1.175T8 8t1.175-2.825T12 4t2.825 1.175T16 8t-1.175 2.825T12 12m-8 8v-2.8q0-.85.438-1.562T5.6 ' +
  '14.55q1.55-.775 3.15-1.162T12 13t3.25.388t3.15 1.162q.725.375 1.163 1.088T20 17.2V20zm2-2h12v-.8q0-.275-.137-.5' +
  't-.363-.35q-1.35-.675-2.725-1.012T12 15t-2.775.338T6.5 16.35q-.225.125-.363.35T6 17.2zm6-8q.825 0 ' +
  '1.413-.587T14 8t-.587-1.412T12 6t-1.412.588T10 8t.588 1.413T12 10"/></svg>';

/** Puts {{name}} at the cursor (in place of the selection). */
export function insertNameAt(ctx: Ctx) {
  const view = ctx.get(editorViewCtx);
  view.dispatch(view.state.tr.insertText(NAME_PLACEHOLDER).scrollIntoView());
  view.focus();
}

/** The headings documents use (the reading view styles h1 to h4). */
const headingOptions = [
  { label: 'Text', level: null },
  { label: 'Überschrift 1', level: 1 },
  { label: 'Überschrift 2', level: 2 },
  { label: 'Überschrift 3', level: 3 },
  { label: 'Überschrift 4', level: 4 },
];

/**
 * The editor of a document's text. preserveSource: until a block is edited, getMarkdown gives back the loaded
 * Markdown exactly, so opening and saving changes nothing; after an edit only the changed blocks are written anew.
 * Pictures, raw HTML and footnotes are no part of documents: they stay text. No code highlighting (CodeMirror)
 * and no LaTeX: a code block is plain.
 */
export function createDocumentEditor(o: { root: HTMLElement; markdown: string; labelledBy?: string }) {
  return new CrepeBuilder({
    root: o.root,
    defaultValue: o.markdown,
    preserveSource: true,
    ariaLabelledBy: o.labelledBy,
    // In a form: Tab leaves the editor as it leaves a textarea (lists nest with Mod-] and lift with Mod-[).
    tabIndent: false,
    locale: germanLocale,
    exclude: ['Image', 'Html', 'Footnote'],
  })
    .addFeature(cursor)
    .addFeature(listItem)
    .addFeature(linkTooltip)
    .addFeature(placeholder, { mode: 'doc' })
    .addFeature(table)
    .addFeature(toolbar)
    .addFeature(topBar, {
      headingOptions,
      buildTopBar: (builder) => {
        builder.getGroup('insert').addItem('name', {
          icon: personIcon,
          label: INSERT_NAME_LABEL,
          active: () => false,
          onRun: insertNameAt,
        });
      },
    })
    .addFeature(blockEdit, {
      textGroup: { h5: null, h6: null },
      buildMenu: (builder) => {
        builder.getGroup('advanced').addItem('name', {
          label: INSERT_NAME_LABEL,
          icon: personIcon,
          onRun: (ctx) => {
            // The "/" and its filter go, as with Crepe's own items.
            ctx.get(commandsCtx).call(clearTextInCurrentBlockCommand.key);
            insertNameAt(ctx);
          },
        });
      },
    });
}
