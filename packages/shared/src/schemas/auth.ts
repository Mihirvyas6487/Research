import { z } from 'zod';
import { UserRoleSchema } from './common.js';

export const LoginRequestSchema = z.object({
  email: z.string().trim().email('Valid email is required'),
  password: z.string().min(1, 'Password is required'),
  totpCode: z.string().trim().length(6).optional(),
  rememberMe: z.boolean().optional(),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const VerifyTotpSchema = z.object({
  secret: z.string().min(1),
  code: z.string().trim().regex(/^\d{6}$/, 'Must be a 6-digit code'),
});

export const AuthUserSchema = z.object({
  id: z.string(),
  email: z.string().email(),
  name: z.string(),
  timezone: z.string(),
  role: UserRoleSchema,
  totpEnabled: z.boolean(),
});
export type AuthUser = z.infer<typeof AuthUserSchema>;

export const LoginResponseSchema = z.object({
  accessToken: z.string(),
  user: AuthUserSchema,
});
export type LoginResponse = z.infer<typeof LoginResponseSchema>;

export const ChangePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(12, 'Password must be at least 12 characters'),
});
export type ChangePasswordRequest = z.infer<typeof ChangePasswordSchema>;
