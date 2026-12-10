"use client";

import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

/**
 * Renders model output and document passages. react-markdown never renders raw
 * HTML, so text from documents can't inject markup. In answers, [n] markers become
 * citation chips.
 */
export function Markdown({
  text,
  onCite,
  citable,
}: {
  text: string;
  /** Called when a citation chip is clicked. Omit to render plain chips. */
  onCite?: (n: number) => void;
  /** Marker numbers that have a citation; others render muted. */
  citable?: Set<number>;
}) {
  const source = onCite || citable ? text.replace(/\[(\d+)\]/g, "[$1](#cite-$1)") : text;

  const components: Components = {
    a({ href, children }) {
      const m = href?.match(/^#cite-(\d+)$/);
      if (m) {
        const n = Number(m[1]);
        const enabled = !!onCite && (!citable || citable.has(n));
        return (
          <button
            type="button"
            disabled={!enabled}
            onClick={() => onCite?.(n)}
            aria-label={`Show source ${n}`}
            className="mx-0.5 inline-flex h-4.5 min-w-4.5 -translate-y-0.5 items-center justify-center rounded bg-zinc-200 px-1 align-middle text-[11px] font-semibold leading-none text-zinc-700 transition enabled:hover:bg-zinc-900 enabled:hover:text-white disabled:opacity-60 dark:bg-zinc-700 dark:text-zinc-200 dark:enabled:hover:bg-zinc-100 dark:enabled:hover:text-zinc-900"
          >
            {n}
          </button>
        );
      }
      return (
        <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="underline underline-offset-2">
          {children}
        </a>
      );
    },
    table: ({ children }) => (
      <div className="my-3 overflow-x-auto rounded-md border border-zinc-200 dark:border-zinc-800">
        <table className="w-full border-collapse text-left text-[13px]">{children}</table>
      </div>
    ),
    th: ({ children }) => <th className="border-b border-zinc-200 bg-zinc-50 px-2.5 py-1.5 font-semibold dark:border-zinc-800 dark:bg-zinc-800/50">{children}</th>,
    td: ({ children }) => <td className="border-b border-zinc-100 px-2.5 py-1.5 align-top dark:border-zinc-800/60">{children}</td>,
    ul: ({ children }) => <ul className="my-2 list-disc space-y-1 pl-5">{children}</ul>,
    ol: ({ children }) => <ol className="my-2 list-decimal space-y-1 pl-5">{children}</ol>,
    p: ({ children }) => <p className="my-2 first:mt-0 last:mb-0">{children}</p>,
    h1: ({ children }) => <p className="mb-1 mt-3 font-semibold">{children}</p>,
    h2: ({ children }) => <p className="mb-1 mt-3 font-semibold">{children}</p>,
    h3: ({ children }) => <p className="mb-1 mt-3 font-semibold">{children}</p>,
    code: ({ children }) => <code className="rounded bg-zinc-100 px-1 py-0.5 text-[0.9em] dark:bg-zinc-800">{children}</code>,
  };

  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={components} skipHtml>
      {source}
    </ReactMarkdown>
  );
}
