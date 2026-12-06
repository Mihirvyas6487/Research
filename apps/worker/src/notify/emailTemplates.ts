import type { EmailEventInput, EmailEventType } from './emailService.js';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

interface EventTheme {
  badgeLabel: string;
  badgeBg: string;
  badgeColor: string;
  accentBorder: string;
  ctaLabel: string;
  cardBg: string;
}

function getEventTheme(ev: EmailEventInput): EventTheme {
  const joined = `${ev.title} ${ev.summaryLines.join(' ')}`.toLowerCase();

  switch (ev.eventType) {
    case 'problemAlerts':
      return {
        badgeLabel: 'PROBLEM ALERT',
        badgeBg: '#ffe4e6',
        badgeColor: '#be123c',
        accentBorder: '#e11d48',
        ctaLabel: 'Check Notifications',
        cardBg: '#fff1f2',
      };
    case 'briefReady': {
      const isProceed = joined.includes('verdict: proceed');
      const isDrop = joined.includes('verdict: drop');
      const isReadyForInterviews = joined.includes('payment_evidence_missing');
      if (isProceed || isReadyForInterviews) {
        return {
          badgeLabel: isReadyForInterviews ? 'READY FOR INTERVIEWS' : 'BRIEF READY · PROCEED',
          badgeBg: '#d1fae5',
          badgeColor: '#065f46',
          accentBorder: '#10b981',
          ctaLabel: 'Open Brief',
          cardBg: '#ffffff',
        };
      }
      if (isDrop) {
        return {
          badgeLabel: 'BRIEF READY · DROP',
          badgeBg: '#ffe4e6',
          badgeColor: '#be123c',
          accentBorder: '#f43f5e',
          ctaLabel: 'Open Brief',
          cardBg: '#ffffff',
        };
      }
      return {
        badgeLabel: 'BRIEF READY · HOLD',
        badgeBg: '#fef3c7',
        badgeColor: '#92400e',
        accentBorder: '#f59e0b',
        ctaLabel: 'Open Brief',
        cardBg: '#ffffff',
      };
    }
    case 'clusterEligible':
      return {
        badgeLabel: 'CLUSTER ELIGIBLE',
        badgeBg: '#e0e7ff',
        badgeColor: '#3730a3',
        accentBorder: '#4f46e5',
        ctaLabel: 'Review in Brain',
        cardBg: '#ffffff',
      };
    case 'pipelineRunFinished': {
      const isFailed = joined.includes('failed');
      return {
        badgeLabel: isFailed ? 'PIPELINE RUN FAILED' : 'PIPELINE RUN COMPLETE',
        badgeBg: isFailed ? '#ffe4e6' : '#d1fae5',
        badgeColor: isFailed ? '#be123c' : '#065f46',
        accentBorder: isFailed ? '#e11d48' : '#4f46e5',
        ctaLabel: 'View Dashboard',
        cardBg: '#ffffff',
      };
    }
    case 'longManualJobFinished':
      return {
        badgeLabel: 'MANUAL JOB COMPLETE',
        badgeBg: '#e0f2fe',
        badgeColor: '#075985',
        accentBorder: '#0ea5e9',
        ctaLabel: 'View Results',
        cardBg: '#ffffff',
      };
    case 'weeklySummary':
      return {
        badgeLabel: 'SUNDAY WEEKLY SUMMARY',
        badgeBg: '#ede9fe',
        badgeColor: '#5b21b6',
        accentBorder: '#6366f1',
        ctaLabel: 'Review Briefs',
        cardBg: '#ffffff',
      };
  }
}

function renderKeyValueOrLine(line: string): string {
  const colonIdx = line.indexOf(':');
  if (colonIdx > 0 && colonIdx < 36 && !line.includes('http')) {
    const label = line.slice(0, colonIdx).trim();
    const value = line.slice(colonIdx + 1).trim();
    return `<tr>
      <td style="padding:6px 0;border-bottom:1px solid #f1f5f9;font-size:13px;line-height:1.5;color:#475569;width:42%;vertical-align:top;">
        <strong style="color:#0f172a;font-weight:600;">${escapeHtml(label)}</strong>
      </td>
      <td style="padding:6px 0 6px 12px;border-bottom:1px solid #f1f5f9;font-size:13px;line-height:1.5;color:#1e293b;vertical-align:top;">
        ${escapeHtml(value)}
      </td>
    </tr>`;
  }

  return `<tr>
    <td colspan="2" style="padding:6px 0;border-bottom:1px solid #f1f5f9;font-size:13px;line-height:1.5;color:#334155;">
      ${escapeHtml(line)}
    </td>
  </tr>`;
}

function renderEventCard(ev: EmailEventInput, cleanBase: string): string {
  const theme = getEventTheme(ev);
  const url = `${cleanBase}${ev.linkPath}`;
  const rowsHtml = ev.summaryLines.map(renderKeyValueOrLine).join('');

  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:18px;background-color:${theme.cardBg};border:1px solid #e2e8f0;border-left:4px solid ${theme.accentBorder};border-radius:10px;overflow:hidden;">
    <tr>
      <td style="padding:20px 22px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
          <tr>
            <td style="padding-bottom:10px;">
              <span style="display:inline-block;padding:4px 10px;border-radius:9999px;background-color:${theme.badgeBg};color:${theme.badgeColor};font-size:11px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;">
                ${escapeHtml(theme.badgeLabel)}
              </span>
            </td>
          </tr>
          <tr>
            <td style="padding-bottom:12px;">
              <h2 style="margin:0;font-size:17px;line-height:1.35;font-weight:700;color:#0f172a;">
                ${escapeHtml(ev.title)}
              </h2>
            </td>
          </tr>
          <tr>
            <td style="padding-bottom:16px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                ${rowsHtml}
              </table>
            </td>
          </tr>
          <tr>
            <td>
              <a href="${escapeHtml(url)}" style="display:inline-block;padding:10px 18px;border-radius:8px;background-color:#4f46e5;color:#ffffff;font-size:13px;font-weight:600;text-decoration:none;">
                ${escapeHtml(theme.ctaLabel)} &rarr;
              </a>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>`;
}

export function buildLavishEmail(
  events: EmailEventInput[],
  baseUrl: string,
): { subject: string; text: string; html: string } {
  const cleanBase = baseUrl.replace(/\/$/, '');
  const subject =
    events.length === 1
      ? `[PainRadar] ${events[0]!.title}`
      : `[PainRadar] ${events.length} updates: ${events
          .map((e) => e.title)
          .slice(0, 2)
          .join(', ')}`;

  const textParts = events.map((ev) => {
    const url = `${cleanBase}${ev.linkPath}`;
    return [`[${ev.eventType}] ${ev.title}`, ...ev.summaryLines, `Open: ${url}`].join('\n');
  });
  const text = `${textParts.join('\n\n---\n\n')}\n\nManage email preferences: ${cleanBase}/settings`;

  const cardsHtml = events.map((ev) => renderEventCard(ev, cleanBase)).join('');
  const subtitle =
    events.length === 1
      ? 'Research & Pipeline Notification'
      : `${events.length} Bundled Updates`;

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1.0" />
    <title>${escapeHtml(subject)}</title>
  </head>
  <body style="margin:0;padding:0;background-color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f1f5f9;padding:28px 14px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;">
            <!-- Brand Header -->
            <tr>
              <td style="padding:22px 24px;background-color:#0f172a;background-image:linear-gradient(135deg,#0f172a 0%,#312e81 100%);border-radius:12px 12px 0 0;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                  <tr>
                    <td>
                      <table role="presentation" cellpadding="0" cellspacing="0">
                        <tr>
                          <td style="width:34px;height:34px;border-radius:8px;background-color:#4f46e5;text-align:center;vertical-align:middle;color:#ffffff;font-size:17px;font-weight:700;">
                            &#9678;
                          </td>
                          <td style="padding-left:12px;">
                            <div style="font-size:17px;font-weight:700;color:#ffffff;letter-spacing:-0.01em;">
                              PainRadar
                            </div>
                            <div style="font-size:12px;color:#cbd5e1;margin-top:2px;">
                              ${escapeHtml(subtitle)}
                            </div>
                          </td>
                        </tr>
                      </table>
                    </td>
                    <td align="right" style="vertical-align:middle;">
                      <span style="display:inline-block;padding:4px 10px;border-radius:9999px;background-color:rgba(255,255,255,0.12);color:#e2e8f0;font-size:11px;font-weight:600;">
                        Public Digest
                      </span>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>

            <!-- Main Content Container -->
            <tr>
              <td style="padding:22px 22px 8px 22px;background-color:#f8fafc;border-left:1px solid #e2e8f0;border-right:1px solid #e2e8f0;">
                ${cardsHtml}
              </td>
            </tr>

            <!-- Footer -->
            <tr>
              <td style="padding:16px 24px 20px 24px;background-color:#f8fafc;border:1px solid #e2e8f0;border-top:none;border-radius:0 0 12px 12px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                  <tr>
                    <td style="font-size:11px;line-height:1.5;color:#64748b;">
                      Sent by <strong>PainRadar</strong> &middot; Contains only public counts, verdicts, and links.
                    </td>
                    <td align="right" style="font-size:11px;white-space:nowrap;">
                      <a href="${escapeHtml(cleanBase)}/settings" style="color:#4f46e5;text-decoration:none;font-weight:600;">
                        Notification Settings
                      </a>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject, text, html };
}

export type { EmailEventType };
