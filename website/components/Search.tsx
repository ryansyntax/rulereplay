"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { searchRecords } from "@/content/docs";

export function Search({ version = "latest" }: { version?: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");

  const close = () => {
    dialog.current?.close();
    setQuery("");
  };

  const open = () => {
    dialog.current?.showModal();
    requestAnimationFrame(() => input.current?.focus());
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isTyping =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.isContentEditable;
      if (
        (event.key === "/" && !isTyping) ||
        (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey))
      ) {
        event.preventDefault();
        open();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const results = useMemo(() => {
    const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
    if (terms.length === 0) return searchRecords.slice(0, 6);
    return searchRecords
      .filter((record) => terms.every((term) => record.text.includes(term)))
      .slice(0, 8);
  }, [query]);

  return (
    <>
      <button className="search-trigger" type="button" onClick={open}>
        <span aria-hidden="true">⌕</span>
        <span>Search docs</span>
        <kbd>⌘ K</kbd>
      </button>
      <dialog
        className="search-dialog"
        ref={dialog}
        onClick={(event) => {
          if (event.target === dialog.current) close();
        }}
        onCancel={() => setQuery("")}
      >
        <div className="search-panel">
          <div className="search-input-row">
            <span aria-hidden="true">⌕</span>
            <label className="sr-only" htmlFor="docs-search">
              Search documentation
            </label>
            <input
              id="docs-search"
              ref={input}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search laws, recipes, APIs…"
              autoComplete="off"
            />
            <button type="button" onClick={close} aria-label="Close search">
              Esc
            </button>
          </div>
          <div className="search-results" aria-live="polite">
            {results.length > 0 ? (
              results.map((result) => (
                <Link
                  href={`/docs/${version}/${result.slug}`}
                  key={result.slug}
                  onClick={close}
                >
                  <span>{result.group}</span>
                  <strong>{result.title}</strong>
                  <small>{result.description}</small>
                </Link>
              ))
            ) : (
              <p className="empty-search">
                No pages match “{query}”. Try a law name or product guarantee.
              </p>
            )}
          </div>
          <div className="search-hint">
            <span>Tab Select</span>
            <span>Enter Open</span>
            <span>Esc Close</span>
          </div>
        </div>
      </dialog>
    </>
  );
}
