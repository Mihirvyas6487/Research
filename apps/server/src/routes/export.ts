import { Item, ProblemLogEntry } from '@painradar/db';
import { Router, type Router as ExpressRouter } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { buildFullBackupPayload, formatBackupFilename } from '../services/backupService.js';

export const exportRouter: ExpressRouter = Router();
exportRouter.use(requireAuth);

function escapeCsvCell(val: unknown): string {
  const str = String(val ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

exportRouter.get('/log.json', async (_req, res, next) => {
  try {
    const entries = await ProblemLogEntry.find().sort({ totalScore: -1 }).lean();
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', 'attachment; filename="painradar-problem-log.json"');
    res.json({ entries });
  } catch (err) {
    next(err);
  }
});

exportRouter.get('/log.csv', async (_req, res, next) => {
  try {
    const entries = await ProblemLogEntry.find().sort({ totalScore: -1 }).lean();
    const headers = [
      'Title',
      'Status',
      'Total Score (35)',
      'Who Has It',
      'Problem',
      'Current Workaround',
      'Tools Mentioned',
      'Frequency',
      'Pain (1-5)',
      'Willingness To Pay',
      'Tags',
      'Evidence Links',
      'Created At',
    ];
    const rows = entries.map((e) =>
      [
        e.title,
        e.status,
        e.totalScore,
        e.who,
        e.problem,
        e.currentWorkaround,
        e.toolsMentioned.join('; '),
        e.frequency,
        e.pain,
        e.willingnessToPay,
        e.tags.join('; '),
        e.linkedEvidence.map((ev) => ev.url).join('; '),
        e.createdAt.toISOString(),
      ]
        .map(escapeCsvCell)
        .join(','),
    );

    const csv = [headers.join(','), ...rows].join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="painradar-problem-log.csv"');
    res.send(csv);
  } catch (err) {
    next(err);
  }
});

exportRouter.get('/search.csv', async (req, res, next) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const filter: Record<string, unknown> = q ? { $text: { $search: q } } : {};
    const items = await Item.find(filter).sort({ _id: -1 }).limit(500).lean();

    const headers = ['Source', 'Title', 'Signal Score', 'Status', 'Community', 'URL', 'Date'];
    const rows = items.map((i) =>
      [
        i.source,
        i.title,
        i.signalScore,
        i.status,
        i.communityLabel,
        i.url,
        i.createdAtSource.toISOString(),
      ]
        .map(escapeCsvCell)
        .join(','),
    );

    const csv = [headers.join(','), ...rows].join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="painradar-search-export.csv"');
    res.send(csv);
  } catch (err) {
    next(err);
  }
});

exportRouter.get('/all.json', async (_req, res, next) => {
  try {
    const payload = await buildFullBackupPayload();
    const filename = formatBackupFilename();
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.json(payload);
  } catch (err) {
    next(err);
  }
});
