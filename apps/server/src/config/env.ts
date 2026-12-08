import { z } from 'zod';
import dotenv from 'dotenv';

if (process.env.NODE_ENV !== 'test') {
  dotenv.config({ path: '../../.env' });
  dotenv.config();
}

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  MONGO_URI: z.string().min(1, 'MONGO_URI is required'),
  REDIS_URL: z.string().min(1, 'REDIS_URL is required'),
  JWT_ACCESS_SECRET: z.string().min(16, 'JWT_ACCESS_SECRET must be at least 16 chars'),
  JWT_REFRESH_SECRET: z.string().min(16, 'JWT_REFRESH_SECRET must be at least 16 chars'),
  CLIENT_ORIGIN: z.string().url().default('http://localhost:5173'),
  SEED_USER_1_EMAIL: z.string().email().optional().or(z.literal('')),
  SEED_USER_1_PASSWORD: z.string().optional(),
  SEED_USER_2_EMAIL: z.string().email().optional().or(z.literal('')),
  SEED_USER_2_PASSWORD: z.string().optional(),
  STACKEXCHANGE_KEY: z.string().optional(),
  YOUTUBE_API_KEY: z.string().optional(),
  BLUESKY_HANDLE: z.string().optional(),
  BLUESKY_APP_PASSWORD: z.string().optional(),
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  VAPID_SUBJECT: z.string().optional(),
  EMAIL_PROVIDER: z.enum(['smtp', 'resend', 'apps_script', 'none']).default('none'),
  EMAIL_FROM: z.string().optional(),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().optional(),
  SMTP_SECURE: z.string().optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  RESEND_API_KEY: z.string().optional(),
  EMAIL_WEBHOOK_URL: z.string().optional(),
  EMAIL_WEBHOOK_SECRET: z.string().optional(),
  APP_BASE_URL: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  LLM_MODEL: z.string().optional(),
  LLM_TIER: z.enum(['free', 'paid']).default('free'),
});

export type Env = z.infer<typeof EnvSchema>;

let cachedEnv: Env | null = null;

export function getEnv(): Env {
  if (cachedEnv) return cachedEnv;
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const formatted = parsed.error.flatten().fieldErrors;
    throw new Error(`Invalid environment configuration: ${JSON.stringify(formatted)}`);
  }
  if (parsed.data.NODE_ENV !== 'test' && !parsed.data.LLM_MODEL?.trim()) {
    throw new Error(
      'Invalid environment configuration: LLM_MODEL is required (no default model is assumed)',
    );
  }
  cachedEnv = parsed.data;
  return cachedEnv;
}
