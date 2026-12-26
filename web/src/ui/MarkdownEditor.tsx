import { useEffect, useImperativeHandle, useRef, type Ref } from 'react';
import { editorViewCtx } from '@milkdown/kit/core';
import { createDocumentEditor } from '../lib/documentEditor.ts';
import './markdownEditor.css';

export type MarkdownEditorHandle = {
  /** The Markdown now (also right after typing, before onChange had its turn). */
  getMarkdown: () => string;
  /** Puts the focus into the text (a click on the label). */
  focus: () => void;
};

/**
 * The visual Markdown editor (Milkdown Crepe) of a document: top bar, toolbar on a selection, "/" menu, tables
 * and checklists. Loaded with the edit page only. `initial` is read once: the editor keeps its own state.
 * `onFailed` is called when the editor cannot start; saving must then be refused (the edits would be lost).
 */
export function MarkdownEditor({
  initial,
  labelledBy,
  onChange,
  onFailed,
  ref,
}: {
  initial: string;
  labelledBy: string;
  onChange: (markdown: string) => void;
  onFailed: () => void;
  ref?: Ref<MarkdownEditorHandle>;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<ReturnType<typeof createDocumentEditor> | null>(null);
  const ready = useRef(false);
  const initialRef = useRef(initial);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onFailedRef = useRef(onFailed);
  onFailedRef.current = onFailed;

  useImperativeHandle(
    ref,
    () => ({
      getMarkdown: () => (ready.current && editorRef.current ? editorRef.current.getMarkdown() : initialRef.current),
      focus: () => {
        if (ready.current) editorRef.current?.editor.action((ctx) => ctx.get(editorViewCtx).focus());
      },
    }),
    [],
  );

  useEffect(() => {
    // Each mount gets its own element: under StrictMode the first editor is destroyed while the second one starts.
    const host = document.createElement('div');
    rootRef.current?.append(host);
    const editor = createDocumentEditor({ root: host, markdown: initialRef.current, labelledBy });
    editor.on((listen) => listen.markdownUpdated((_, markdown) => onChangeRef.current(markdown)));
    editorRef.current = editor;
    let gone = false;
    const created = editor.create().then(
      () => {
        if (!gone) ready.current = true;
        return true;
      },
      (error: unknown) => {
        console.error('[Editor]', error);
        if (!gone) onFailedRef.current();
        return false;
      },
    );
    return () => {
      gone = true;
      ready.current = false;
      if (editorRef.current === editor) editorRef.current = null;
      // Out of sight at once (a StrictMode remount shows only the new one), removed once it is destroyed.
      host.hidden = true;
      void created
        .then((ok) => (ok ? editor.destroy() : undefined))
        .catch((error: unknown) => console.error('[Editor]', error))
        .finally(() => host.remove());
    };
  }, [labelledBy]);

  return <div ref={rootRef} className="document-editor" />;
}
