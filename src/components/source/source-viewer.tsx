"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SourceRef } from './source-chip';

export type SourceViewerProps = {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  sources: SourceRef[];
  initialIndex?: number;
  query?: string;
};

type SourcePreview = {
  document: { id: string; title: string; mime_type: string };
  kind: 'csv' | 'pdf' | 'docx' | 'txt' | 'unknown';
  html: string;
  meta?: { sheet?: string; row_no?: number; chunk_index?: number };
};

export function SourceViewer({ isOpen, onOpenChange, sources, initialIndex = 0, query }: SourceViewerProps) {
  const [activeIndex, setActiveIndex] = useState(initialIndex);
  const [data, setData] = useState<SourcePreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setActiveIndex(initialIndex);
  }, [initialIndex, isOpen]);

  const active = sources[activeIndex];

  const fetchPreview = useCallback(async () => {
    if (!isOpen || !active) return;
    setLoading(true);
    setError(null);
    setData(null);
    try {
      const params = new URLSearchParams();
      params.set('documentId', active.documentId);
      if (active.chunkId) params.set('chunkId', active.chunkId);
      if (active.sheet) params.set('sheet', active.sheet);
      if (active.row_no !== undefined) params.set('rowNo', String(active.row_no));
      if (query) params.set('q', query);
      const res = await fetch(`/api/sources/preview?${params.toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      setData(json as SourcePreview);
    } catch {
      setError('Kunde inte ladda källa');
    } finally {
      setLoading(false);
    }
  }, [active, isOpen, query]);

  useEffect(() => {
    fetchPreview();
  }, [fetchPreview]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onOpenChange(false);
      } else if (e.key === 'ArrowLeft') {
        setActiveIndex((i) => Math.max(0, i - 1));
      } else if (e.key === 'ArrowRight') {
        setActiveIndex((i) => Math.min(sources.length - 1, i + 1));
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onOpenChange, sources.length]);

  const headerSub = useMemo(() => {
    if (!active) return '';
    if (active.location) return active.location;
    if (active.sheet || active.row_no) {
      return [active.sheet, active.row_no != null ? `rad ${active.row_no}` : null].filter(Boolean).join(' ');
    }
    return '';
  }, [active]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50"
      role="dialog"
      aria-modal="true"
      aria-label="Källförhandsvisning"
    >
      <div
        className="absolute inset-0 bg-black/30"
        onClick={() => onOpenChange(false)}
      />
      <div className="absolute inset-y-0 right-0 w-full max-w-2xl bg-white shadow-xl border-l flex flex-col">
        <div className="flex items-center justify-between px-4 py-3 border-b">
          <div className="min-w-0">
            <div className="truncate text-sm text-zinc-500">Källa {activeIndex + 1}/{sources.length}</div>
            <div className="truncate font-medium text-zinc-900">{data?.document?.title || active?.title || 'Källa'}</div>
            {headerSub && <div className="truncate text-xs text-zinc-500">{headerSub}</div>}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="px-2 py-1 text-sm text-zinc-700 hover:text-zinc-900 disabled:opacity-40"
              onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
              disabled={activeIndex === 0}
            >
              Föregående
            </button>
            <button
              type="button"
              className="px-2 py-1 text-sm text-zinc-700 hover:text-zinc-900 disabled:opacity-40"
              onClick={() => setActiveIndex((i) => Math.min(sources.length - 1, i + 1))}
              disabled={activeIndex >= sources.length - 1}
            >
              Nästa
            </button>
            <button
              type="button"
              className="ml-2 text-zinc-700 hover:text-zinc-900"
              onClick={() => onOpenChange(false)}
              aria-label="Stäng"
            >
              ✕
            </button>
          </div>
        </div>
        <div ref={containerRef} className="flex-1 overflow-auto p-4">
          {loading && (
            <div className="text-sm text-zinc-500">Laddar…</div>
          )}
          {error && !loading && (
            <div className="text-sm text-red-600">{error}</div>
          )}
          {!loading && !error && data && (
            <div className="prose prose-zinc max-w-none" dangerouslySetInnerHTML={{ __html: data.html }} />
          )}
        </div>
        <div className="px-4 py-2 border-t text-xs text-zinc-500">
          <a className="text-blue-600 hover:underline" href="#">Visa i biblioteket</a>
        </div>
      </div>
    </div>
  );
} 