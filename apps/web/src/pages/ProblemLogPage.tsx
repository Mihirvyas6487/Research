import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ProblemLogEntryDto,
  ProblemLogScores,
  ProblemLogStatus,
} from '@painradar/shared';
import { Download, ExternalLink, Plus, Table, Columns3 } from 'lucide-react';
import { apiFetch, getAccessToken } from '../api/client';
import { Button } from '../components/Button';
import { ErrorBanner, LoadingSkeleton } from '../components/QueryFeedback';
import { useToast } from '../components/Toast';

const STATUSES: ProblemLogStatus[] = [
  'new',
  'shortlisted',
  'interviewing',
  'validated',
  'rejected',
  'parked',
];

const SCORE_FIELDS: Array<{ key: keyof ProblemLogScores; label: string }> = [
  { key: 'pain', label: 'Pain' },
  { key: 'frequency', label: 'Frequency' },
  { key: 'moneyAttached', label: 'Money Attached' },
  { key: 'existingPaidSolutions', label: 'Existing Paid Solutions' },
  { key: 'reachability', label: 'Reachability' },
  { key: 'buildability', label: 'Buildability (2-3 mo)' },
  { key: 'unfairAdvantage', label: 'Unfair Advantage' },
];

export function ProblemLogPage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [view, setView] = useState<'kanban' | 'table'>('kanban');
  const [selected, setSelected] = useState<ProblemLogEntryDto | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newProblem, setNewProblem] = useState('');
  const [noteText, setNoteText] = useState('');
  const [interviewNotes, setInterviewNotes] = useState('');
  const [interviewContact, setInterviewContact] = useState('');

  const logQuery = useQuery({
    queryKey: ['problem-log'],
    queryFn: () => apiFetch<{ entries: ProblemLogEntryDto[] }>('/log'),
  });

  const createEntry = useMutation({
    mutationFn: () =>
      apiFetch<{ entry: ProblemLogEntryDto }>('/log', {
        method: 'POST',
        body: JSON.stringify({ title: newTitle, problem: newProblem }),
      }),
    onSuccess: () => {
      setNewTitle('');
      setNewProblem('');
      setShowAdd(false);
      void queryClient.invalidateQueries({ queryKey: ['problem-log'] });
      toast.success('Problem log entry created');
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to create entry'),
  });

  const updateEntry = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Record<string, unknown> }) =>
      apiFetch<{ entry: ProblemLogEntryDto }>(`/log/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }),
    onMutate: async ({ id, patch }) => {
      await queryClient.cancelQueries({ queryKey: ['problem-log'] });
      const prev = queryClient.getQueryData<{ entries: ProblemLogEntryDto[] }>(['problem-log']);
      if (prev) {
        queryClient.setQueryData(['problem-log'], {
          entries: prev.entries.map((e) => (e.id === id ? { ...e, ...patch } : e)),
        });
      }
      return { prev };
    },
    onSuccess: (res) => {
      if (selected?.id === res.entry.id) setSelected(res.entry);
      void queryClient.invalidateQueries({ queryKey: ['problem-log'] });
      toast.success('Entry updated');
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to update entry'),
  });

  const addNote = useMutation({
    mutationFn: ({ id, text }: { id: string; text: string }) =>
      apiFetch<{ entry: ProblemLogEntryDto }>(`/log/${id}/notes`, {
        method: 'POST',
        body: JSON.stringify({ text }),
      }),
    onSuccess: (res) => {
      setNoteText('');
      setSelected(res.entry);
      void queryClient.invalidateQueries({ queryKey: ['problem-log'] });
    },
  });

  const addInterview = useMutation({
    mutationFn: ({ id }: { id: string }) =>
      apiFetch<{ entry: ProblemLogEntryDto }>(`/log/${id}/interviews`, {
        method: 'POST',
        body: JSON.stringify({
          contactName: interviewContact || undefined,
          date: new Date().toISOString().slice(0, 10),
          notes: interviewNotes,
          signalStrength: 'medium',
        }),
      }),
    onSuccess: (res) => {
      setInterviewNotes('');
      setInterviewContact('');
      setSelected(res.entry);
      void queryClient.invalidateQueries({ queryKey: ['problem-log'] });
    },
  });

  const handleExport = async (format: 'csv' | 'json') => {
    const token = getAccessToken();
    const res = await fetch(`/api/v1/export/log.${format}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      credentials: 'include',
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `painradar-problem-log.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const entries = logQuery.data?.entries ?? [];

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Problem Log
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Score opportunities on the 7-question filter and track customer interviews.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            onClick={() => setView(view === 'kanban' ? 'table' : 'kanban')}
            className="text-xs"
          >
            {view === 'kanban' ? <Table className="w-4 h-4" aria-hidden="true" /> : <Columns3 className="w-4 h-4" aria-hidden="true" />}
            {view === 'kanban' ? 'Table View' : 'Kanban View'}
          </Button>
          <Button variant="secondary" onClick={() => void handleExport('csv')} className="text-xs">
            <Download className="w-4 h-4" aria-hidden="true" />
            Export CSV
          </Button>
          <Button variant="secondary" onClick={() => void handleExport('json')} className="text-xs">
            <Download className="w-4 h-4" aria-hidden="true" />
            JSON
          </Button>
          <Button onClick={() => setShowAdd((s) => !s)} className="text-xs">
            <Plus className="w-4 h-4" aria-hidden="true" />
            New Entry
          </Button>
        </div>
      </header>

      {logQuery.isLoading && <LoadingSkeleton label="Loading problem log..." />}
      {logQuery.isError && (
        <ErrorBanner
          message={(logQuery.error as Error).message || 'Failed to load problem log'}
          onRetry={() => void logQuery.refetch()}
        />
      )}

      {showAdd && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createEntry.mutate();
          }}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3"
        >
          <input
            type="text"
            required
            placeholder="Problem title"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
          />
          <textarea
            required
            rows={3}
            placeholder="Describe the problem..."
            value={newProblem}
            onChange={(e) => setNewProblem(e.target.value)}
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
          />
          <button
            type="submit"
            className="rounded-lg bg-indigo-600 text-white px-4 py-2 text-xs font-medium"
          >
            Create Entry
          </button>
        </form>
      )}

      {view === 'kanban' ? (
        <div className="grid gap-4 md:grid-cols-3 lg:grid-cols-6">
          {STATUSES.map((status) => {
            const col = entries.filter((e) => e.status === status);
            return (
              <div
                key={status}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100/60 dark:bg-slate-900/60 p-3 space-y-2.5"
              >
                <div className="flex items-center justify-between text-xs font-semibold uppercase text-slate-600 dark:text-slate-400">
                  <span>{status}</span>
                  <span>{col.length}</span>
                </div>
                {col.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => setSelected(entry)}
                    className="w-full text-left rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-3 space-y-1.5 hover:border-indigo-400"
                  >
                    <div className="text-xs font-semibold line-clamp-2">{entry.title}</div>
                    <div className="text-[11px] text-indigo-600 dark:text-indigo-400 font-mono">
                      Score: {entry.totalScore}/35
                    </div>
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Title</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Total Score</th>
                <th className="px-4 py-3">Notes / Interviews</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {entries.map((entry) => (
                <tr
                  key={entry.id}
                  onClick={() => setSelected(entry)}
                  className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40"
                >
                  <td className="px-4 py-3 font-medium">{entry.title}</td>
                  <td className="px-4 py-3 uppercase text-xs">{entry.status}</td>
                  <td className="px-4 py-3 font-mono text-xs">{entry.totalScore}/35</td>
                  <td className="px-4 py-3 text-xs text-slate-500">
                    {entry.notes.length} notes · {entry.interviews.length} interviews
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Entry Detail Panel */}
      {selected && (
        <section className="rounded-xl border border-indigo-300 dark:border-indigo-800 bg-white dark:bg-slate-900 p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold">{selected.title}</h2>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">{selected.problem}</p>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={selected.status}
                onChange={(e) =>
                  updateEntry.mutate({
                    id: selected.id,
                    patch: { status: e.target.value },
                  })
                }
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs uppercase font-medium"
              >
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="text-xs text-slate-500 hover:text-slate-800 px-2 py-1"
              >
                Close
              </button>
            </div>
          </div>

          {/* 7-Question Scoring Filter */}
          <div className="rounded-lg bg-slate-50 dark:bg-slate-950 p-4 space-y-3">
            <div className="text-xs font-semibold">
              7-Question Filter (Total: {selected.totalScore} / 35)
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {SCORE_FIELDS.map((f) => (
                <label key={f.key} className="block text-xs">
                  <span className="text-slate-600 dark:text-slate-400">{f.label}</span>
                  <input
                    type="number"
                    min={1}
                    max={5}
                    value={selected.scores[f.key]}
                    onChange={(e) => {
                      const val = Math.min(5, Math.max(1, Number(e.target.value)));
                      const nextScores = { ...selected.scores, [f.key]: val };
                      updateEntry.mutate({ id: selected.id, patch: { scores: nextScores } });
                    }}
                    className="mt-1 w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-sm"
                  />
                </label>
              ))}
            </div>
          </div>

          {/* Linked Evidence */}
          {selected.linkedEvidence.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold uppercase text-slate-500">Linked Evidence</div>
              {selected.linkedEvidence.map((ev, i) => (
                <div key={i} className="text-xs border-l-2 border-indigo-400 pl-3 space-y-1">
                  <p className="italic">&ldquo;{ev.quote}&rdquo;</p>
                  <a
                    href={ev.url}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-1 text-indigo-600 hover:underline"
                  >
                    Source <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              ))}
            </div>
          )}

          {/* Notes & Interviews */}
          <div className="grid gap-6 md:grid-cols-2">
            <div className="space-y-3">
              <div className="text-xs font-semibold uppercase text-slate-500">Notes</div>
              <div className="space-y-2 max-h-40 overflow-y-auto">
                {selected.notes.map((n, i) => (
                  <div key={i} className="rounded bg-slate-50 dark:bg-slate-950 p-2 text-xs">
                    <span className="font-semibold">{n.authorName}: </span>
                    {n.text}
                  </div>
                ))}
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (noteText.trim()) addNote.mutate({ id: selected.id, text: noteText.trim() });
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  placeholder="Add note..."
                  value={noteText}
                  onChange={(e) => setNoteText(e.target.value)}
                  className="flex-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
                />
                <button
                  type="submit"
                  className="rounded bg-indigo-600 text-white px-3 py-1.5 text-xs"
                >
                  Add
                </button>
              </form>
            </div>

            <div className="space-y-3">
              <div className="text-xs font-semibold uppercase text-slate-500">
                Interview Tracker
              </div>
              <div className="space-y-2 max-h-40 overflow-y-auto">
                {selected.interviews.map((iv, i) => (
                  <div key={i} className="rounded bg-slate-50 dark:bg-slate-950 p-2 text-xs">
                    <div className="font-semibold">
                      {iv.date} {iv.contactName ? `· ${iv.contactName}` : ''} ({iv.signalStrength})
                    </div>
                    <div>{iv.notes}</div>
                  </div>
                ))}
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (interviewNotes.trim()) addInterview.mutate({ id: selected.id });
                }}
                className="space-y-2"
              >
                <input
                  type="text"
                  placeholder="Contact name (optional)"
                  value={interviewContact}
                  onChange={(e) => setInterviewContact(e.target.value)}
                  className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
                />
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="Interview notes..."
                    value={interviewNotes}
                    onChange={(e) => setInterviewNotes(e.target.value)}
                    className="flex-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
                  />
                  <button
                    type="submit"
                    className="rounded bg-indigo-600 text-white px-3 py-1.5 text-xs"
                  >
                    Log
                  </button>
                </div>
              </form>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
