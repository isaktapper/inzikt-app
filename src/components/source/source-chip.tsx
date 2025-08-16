import React from 'react';

export type SourceRef = {
  idx?: number;
  title: string;
  location?: string;
  documentId: string;
  chunkId?: string;
  sheet?: string;
  row_no?: number;
};

export function SourceChip({ source, index, onClick }: { source: SourceRef; index: number; onClick: (index: number) => void; }) {
  return (
    <button
      type="button"
      onClick={() => onClick(index)}
      className="inline-flex items-center gap-1.5 px-2 py-1 bg-slate-50 text-slate-600 rounded-md text-xs border border-slate-200 hover:bg-slate-100"
      aria-label={`Visa källa ${index + 1}: ${source.title}${source.location ? ' — ' + source.location : ''}`}
    >
      <span className="text-slate-500 font-medium">{source.title}</span>
      {source.location && (
        <>
          <span className="text-slate-400">—</span>
          <span className="text-slate-500 text-xs">{source.location}</span>
        </>
      )}
    </button>
  );
} 