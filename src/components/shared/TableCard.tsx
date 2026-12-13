import { ReactNode } from 'react';

interface TableCardProps {
  title: string;
  subtitle?: string;
  rightMeta?: string;
  emptyMessage?: string;
  isEmpty?: boolean;
  children: ReactNode;
}

export function TableCard({
  title,
  subtitle,
  rightMeta,
  emptyMessage,
  isEmpty = false,
  children,
}: TableCardProps) {
  return (
    <section className="border border-slate-200 bg-white rounded-md overflow-hidden">
      <div className="px-6 py-4 border-b border-slate-200 flex items-baseline justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
          {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
        </div>
        {rightMeta && (
          <span className="text-xs font-mono tabular-nums text-slate-500 shrink-0">
            {rightMeta}
          </span>
        )}
      </div>
      {isEmpty ? (
        <div className="px-6 py-8 text-center text-xs text-slate-500">
          {emptyMessage ?? 'No records match the current filter.'}
        </div>
      ) : (
        <div className="overflow-x-auto">{children}</div>
      )}
    </section>
  );
}
