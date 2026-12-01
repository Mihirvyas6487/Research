import { en } from '@painradar/shared';

export function PlaceholderPage({ title }: { title: string }) {
  return (
    <section className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          {title}
        </h1>
        <span className="text-xs text-slate-500 dark:text-slate-400">
          {en.app.lastUpdated}: {new Date().toLocaleTimeString()}
        </span>
      </header>
      <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-8 text-center">
        <h2 className="text-base font-medium text-slate-900 dark:text-slate-100">
          {en.pages.comingSoonTitle}
        </h2>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          {en.pages.comingSoonDescription}
        </p>
      </div>
    </section>
  );
}
