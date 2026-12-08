import React, { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { FileSpreadsheet, FileText, Upload } from 'lucide-react';
import { apiFetch } from '../api/client';
import { Button } from '../components/Button';
import { ErrorBanner } from '../components/QueryFeedback';
import { useToast } from '../components/Toast';

interface ImportResult {
  totalParsed: number;
  createdCount: number;
  skippedCount: number;
}

export function ManualImportPage() {
  const toast = useToast();
  const [tab, setTab] = useState<'paste' | 'csv' | 'sheets'>('paste');

  // Paste state
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [sourceLabel, setSourceLabel] = useState('');
  const [date, setDate] = useState('');
  const [text, setText] = useState('');
  const [isPublic, setIsPublic] = useState(true);

  // CSV state
  const [csvText, setCsvText] = useState('');
  const [csvFileName, setCsvFileName] = useState<string | null>(null);

  // Google Sheets state
  const [sheetUrl, setSheetUrl] = useState('');
  const [sheetResult, setSheetResult] = useState<string | null>(null);

  const importMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      apiFetch<ImportResult>('/items/import', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSuccess: (data) => {
      toast.success(`Imported ${data.createdCount} new item(s)`);
    },
    onError: (err: Error) => {
      toast.error(err.message || 'Import failed');
    },
  });

  const connectSheetMutation = useMutation({
    mutationFn: async () => {
      const created = await apiFetch<{ target: { id: string } }>('/targets', {
        method: 'POST',
        body: JSON.stringify({
          sourceName: 'googlesheets',
          type: 'sheet',
          value: sheetUrl.trim(),
          frequencyMinutes: 360,
          enabled: true,
        }),
      });
      await apiFetch(`/targets/${created.target.id}/run`, { method: 'POST' });
      return created.target.id;
    },
    onSuccess: () => {
      setSheetUrl('');
      setSheetResult('Google Sheet connected and sync queued! Check Explore or Sources & Targets.');
      toast.success('Google Sheet connected and sync queued');
    },
    onError: (err: Error) => {
      toast.error(err.message || 'Failed to connect Google Sheet');
    },
  });

  const handleCsvFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCsvFileName(file.name);
    const content = await file.text();
    setCsvText(content);
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Manual Import & Google Sheets
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Paste Reddit threads, G2/Shopify reviews, Upwork posts, CSVs, or connect a live Google
          Sheet for your private research.
        </p>
      </header>

      <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
        <button
          type="button"
          onClick={() => setTab('paste')}
          className={`inline-flex items-center gap-1.5 min-h-[40px] rounded-lg px-3 py-1.5 text-sm font-medium ${
            tab === 'paste'
              ? 'bg-indigo-600 text-white'
              : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <FileText className="w-4 h-4" aria-hidden="true" />
          Paste Text / URL
        </button>
        <button
          type="button"
          onClick={() => setTab('csv')}
          className={`inline-flex items-center gap-1.5 min-h-[40px] rounded-lg px-3 py-1.5 text-sm font-medium ${
            tab === 'csv'
              ? 'bg-indigo-600 text-white'
              : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Upload className="w-4 h-4" aria-hidden="true" />
          CSV Upload
        </button>
        <button
          type="button"
          onClick={() => setTab('sheets')}
          className={`inline-flex items-center gap-1.5 min-h-[40px] rounded-lg px-3 py-1.5 text-sm font-medium ${
            tab === 'sheets'
              ? 'bg-indigo-600 text-white'
              : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <FileSpreadsheet className="w-4 h-4" aria-hidden="true" />
          Connect Google Sheet
        </button>
      </div>

      {tab === 'paste' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            importMutation.mutate({
              mode: 'paste',
              title: title || undefined,
              url: url || undefined,
              sourceLabel: sourceLabel || undefined,
              date: date || undefined,
              text,
              isPrivate: !isPublic,
            });
          }}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4"
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium mb-1">Title (optional)</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Manual invoice matching pain"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Source Label</label>
              <input
                type="text"
                value={sourceLabel}
                onChange={(e) => setSourceLabel(e.target.value)}
                placeholder="e.g. Reddit (r/SaaS), G2, Upwork, Shopify App Store"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Source URL (optional)</label>
              <input
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://..."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Date (optional)</label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">Raw Text</label>
            <textarea
              required
              rows={6}
              minLength={10}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Paste the review, job post, or thread text here..."
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
            <input
              type="checkbox"
              checked={isPublic}
              onChange={(e) => setIsPublic(e.target.checked)}
            />
            Mark as public (safe to send on free Gemini tier; unchecked = private)
          </label>

          <button
            type="submit"
            disabled={importMutation.isPending}
            className="rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 text-sm font-medium"
          >
            {importMutation.isPending ? 'Importing...' : 'Import Item'}
          </button>
        </form>
      )}

      {tab === 'csv' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            importMutation.mutate({ mode: 'csv', csvText, isPrivate: !isPublic });
          }}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4"
        >
          <p className="text-xs text-slate-500">
            Expected columns: <code>title, text, url, source_label, date</code>
          </p>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-indigo-600/10 text-indigo-600 dark:text-indigo-400">
                <Upload className="w-4 h-4" />
              </div>
              <div className="text-xs">
                <div className="font-medium text-slate-900 dark:text-slate-100">
                  {csvFileName ? csvFileName : 'Upload a .csv file'}
                </div>
                <div className="text-slate-500 dark:text-slate-400">
                  {csvFileName
                    ? 'CSV loaded into editor below'
                    : 'Or paste CSV rows directly into the box below'}
                </div>
              </div>
            </div>
            <label className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-3.5 py-2 text-xs font-medium cursor-pointer transition-colors">
              <Upload className="w-3.5 h-3.5" />
              {csvFileName ? 'Replace File' : 'Choose CSV File'}
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => void handleCsvFile(e)}
                className="sr-only"
              />
            </label>
          </div>
          <textarea
            required
            rows={8}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            placeholder={'title,text,url,source_label,date\n"Slow reports","We do this manually...",https://...,G2,2026-11-28'}
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-xs"
          />
          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
            <input
              type="checkbox"
              checked={isPublic}
              onChange={(e) => setIsPublic(e.target.checked)}
            />
            Mark rows as public (safe to send on free Gemini tier; unchecked = private)
          </label>
          <button
            type="submit"
            disabled={importMutation.isPending}
            className="rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 text-sm font-medium"
          >
            {importMutation.isPending ? 'Importing CSV...' : 'Import CSV Rows'}
          </button>
        </form>
      )}

      {tab === 'sheets' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setSheetResult(null);
            connectSheetMutation.mutate();
          }}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4"
        >
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Share your Google Sheet as <strong>Anyone with the link can view</strong> (with columns{' '}
            <code>title, text, url, source_label, date</code>) and paste its URL below. PainRadar
            will sync it on schedule and on demand.
          </p>
          <div>
            <label className="block text-xs font-medium mb-1">Google Sheet URL</label>
            <input
              type="url"
              required
              value={sheetUrl}
              onChange={(e) => setSheetUrl(e.target.value)}
              placeholder="https://docs.google.com/spreadsheets/d/..."
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <Button type="submit" loading={connectSheetMutation.isPending}>
            {connectSheetMutation.isPending ? 'Connecting...' : 'Connect & Sync Sheet'}
          </Button>
          {sheetResult && (
            <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-300 dark:border-emerald-800 p-3 text-xs text-emerald-800 dark:text-emerald-200">
              {sheetResult}
            </div>
          )}
          {connectSheetMutation.isError && (
            <ErrorBanner message={(connectSheetMutation.error as Error).message} />
          )}
        </form>
      )}

      {importMutation.isError && (
        <ErrorBanner message={(importMutation.error as Error).message || 'Import failed'} />
      )}

      {importMutation.isSuccess && (
        <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-300 dark:border-emerald-800 p-4 text-sm text-emerald-800 dark:text-emerald-300">
          Imported {importMutation.data.createdCount} new item(s) (parsed{' '}
          {importMutation.data.totalParsed}, skipped {importMutation.data.skippedCount} duplicate(s)).
        </div>
      )}
    </div>
  );
}
