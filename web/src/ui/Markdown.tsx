import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';

// Each element styled here (no typography plugin). `node` is react-markdown's syntax tree node: not for the DOM.
const components: Components = {
  h1: ({ node: _, ...p }) => <h2 className="mt-8 mb-3 font-display text-3xl text-white first:mt-0" {...p} />,
  h2: ({ node: _, ...p }) => <h3 className="mt-7 mb-2 font-display text-2xl text-white first:mt-0" {...p} />,
  h3: ({ node: _, ...p }) => <h4 className="mt-6 mb-2 text-lg font-semibold text-white first:mt-0" {...p} />,
  h4: ({ node: _, ...p }) => <h5 className="mt-5 mb-2 font-semibold text-white first:mt-0" {...p} />,
  p: ({ node: _, ...p }) => <p className="my-3 leading-relaxed" {...p} />,
  // A task list (- [ ] / - [x]) has no bullets: its checkboxes stand in for them.
  ul: ({ node: _, className, ...p }) => (
    <ul
      className={
        className?.includes('contains-task-list')
          ? 'my-3 space-y-1.5 pl-1'
          : 'my-3 list-disc space-y-1.5 pl-6 marker:text-gold/70'
      }
      {...p}
    />
  ),
  ol: ({ node: _, ...p }) => <ol className="my-3 list-decimal space-y-1.5 pl-6 marker:text-white/50" {...p} />,
  li: ({ node: _, ...p }) => <li className="leading-relaxed" {...p} />,
  strong: ({ node: _, ...p }) => <strong className="font-semibold text-white" {...p} />,
  blockquote: ({ node: _, ...p }) => (
    <blockquote className="my-4 border-l-2 border-gold/50 pl-4 text-white/70" {...p} />
  ),
  del: ({ node: _, ...p }) => <del className="text-white/45" {...p} />,
  // Task list checkboxes are shown, not ticked: react-markdown renders them disabled.
  input: ({ node: _, ...p }) => <input {...p} className="mr-2 size-3.5 translate-y-px accent-gold" />,
  // Tables scroll sideways on small screens instead of widening the page.
  table: ({ node: _, ...p }) => (
    <div className="my-4 overflow-x-auto rounded-[4px] border border-white/10">
      <table className="w-full border-collapse text-left" {...p} />
    </div>
  ),
  thead: ({ node: _, ...p }) => <thead className="bg-white/[0.04]" {...p} />,
  th: ({ node: _, ...p }) => (
    <th
      className="border-b border-white/10 px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-white/55"
      {...p}
    />
  ),
  td: ({ node: _, ...p }) => <td className="border-t border-white/[0.06] px-3 py-2 align-top" {...p} />,
  hr: () => <hr className="my-6 border-white/10" />,
  // Merged with react-markdown's own class (language-x on fenced code), which must not replace the styling.
  code: ({ node: _, className, ...p }) => (
    <code className={`rounded-[3px] bg-white/[0.06] px-1 py-0.5 text-[0.9em] ${className ?? ''}`} {...p} />
  ),
  pre: ({ node: _, ...p }) => (
    <pre className="my-4 overflow-x-auto rounded-[4px] bg-black/30 p-3 [&>code]:bg-transparent [&>code]:p-0" {...p} />
  ),
  // Links leave the app in a new tab, without access to it.
  a: ({ node: _, ...p }) => (
    <a
      {...p}
      className="text-gold underline underline-offset-4 hover:text-white"
      target="_blank"
      rel="noopener noreferrer"
    />
  ),
  // Pictures are not part of documents: shown as their text.
  img: ({ alt }) => <>{alt}</>,
};

/**
 * A document's Markdown, with GitHub's additions (tables, task lists, strikethrough). Raw HTML is dropped (skipHtml, and no rehype-raw), and react-markdown's default URL
 * check removes javascript: and other unsafe links.
 */
export function Markdown({ children }: { children: string }) {
  return (
    <div className="text-sm text-white/80 sm:text-[15px]">
      <ReactMarkdown skipHtml remarkPlugins={[remarkGfm]} components={components}>
        {children}
      </ReactMarkdown>
    </div>
  );
}
