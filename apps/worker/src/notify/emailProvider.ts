import nodemailer from 'nodemailer';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export type EmailProviderName = 'smtp' | 'resend' | 'apps_script' | 'none';

export interface EmailProvider {
  name: EmailProviderName;
  send(msg: EmailMessage): Promise<void>;
}

export interface EmailConfigStatus {
  configured: boolean;
  provider: EmailProviderName;
  missingEnvVars: string[];
}

export function getEmailConfigStatus(env: NodeJS.ProcessEnv = process.env): EmailConfigStatus {
  const rawProvider = (env.EMAIL_PROVIDER || 'none').toLowerCase();
  const provider: EmailProviderName =
    rawProvider === 'smtp' || rawProvider === 'resend' || rawProvider === 'apps_script'
      ? rawProvider
      : 'none';

  const missing: string[] = [];
  if (provider === 'none') {
    missing.push('EMAIL_PROVIDER');
    return { configured: false, provider, missingEnvVars: missing };
  }

  if (provider === 'apps_script') {
    if (!env.EMAIL_WEBHOOK_URL?.trim()) missing.push('EMAIL_WEBHOOK_URL');
    return { configured: missing.length === 0, provider, missingEnvVars: missing };
  }

  if (!env.EMAIL_FROM?.trim()) missing.push('EMAIL_FROM');

  if (provider === 'smtp') {
    if (!env.SMTP_HOST?.trim()) missing.push('SMTP_HOST');
    if (!env.SMTP_USER?.trim()) missing.push('SMTP_USER');
    if (!env.SMTP_PASS?.trim()) missing.push('SMTP_PASS');
  } else if (provider === 'resend') {
    if (!env.RESEND_API_KEY?.trim()) missing.push('RESEND_API_KEY');
  }

  return {
    configured: missing.length === 0,
    provider,
    missingEnvVars: missing,
  };
}

export function createEmailProvider(env: NodeJS.ProcessEnv = process.env): EmailProvider {
  const status = getEmailConfigStatus(env);
  if (!status.configured) {
    return {
      name: status.provider,
      async send() {
        throw new Error(
          `Email provider (${status.provider}) is not configured. Missing: ${status.missingEnvVars.join(', ')}`,
        );
      },
    };
  }

  if (status.provider === 'apps_script') {
    const webhookUrl = env.EMAIL_WEBHOOK_URL!.trim();
    const secret = env.EMAIL_WEBHOOK_SECRET?.trim() || '';
    return {
      name: 'apps_script',
      async send(msg) {
        const res = await fetch(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(15_000),
          body: JSON.stringify({
            secret,
            to: msg.to,
            subject: msg.subject,
            text: msg.text,
            html: msg.html,
          }),
        });
        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          throw new Error(`Apps Script HTTP ${res.status}: ${errText.slice(0, 200)}`);
        }
        const bodyText = await res.text().catch(() => '');
        if (bodyText) {
          try {
            const parsed = JSON.parse(bodyText) as { ok?: boolean; error?: string };
            if (parsed.ok === false) {
              throw new Error(`Apps Script error: ${parsed.error || 'unknown'}`);
            }
          } catch (e) {
            if (e instanceof SyntaxError) return;
            throw e;
          }
        }
      },
    };
  }

  const from = env.EMAIL_FROM!.trim();

  if (status.provider === 'smtp') {
    const port = Number(env.SMTP_PORT || 587);
    const secure = env.SMTP_SECURE === 'true' || port === 465;
    const transporter = nodemailer.createTransport({
      host: env.SMTP_HOST!.trim(),
      port,
      secure,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
      auth: {
        user: env.SMTP_USER!.trim(),
        pass: env.SMTP_PASS!.trim(),
      },
    });
    return {
      name: 'smtp',
      async send(msg) {
        await transporter.sendMail({
          from,
          to: msg.to,
          subject: msg.subject,
          text: msg.text,
          html: msg.html,
        });
      },
    };
  }

  const apiKey = env.RESEND_API_KEY!.trim();
  return {
    name: 'resend',
    async send(msg) {
      const recipients = msg.to
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from,
          to: recipients,
          subject: msg.subject,
          text: msg.text,
          html: msg.html,
        }),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`Resend HTTP ${res.status}: ${errText.slice(0, 200)}`);
      }
    },
  };
}
