import { describe, expect, it } from 'vitest';
import { LoginRequestSchema, CursorPaginationQuerySchema, en } from '../index.js';

describe('Shared schemas & i18n', () => {
  it('validates login request', () => {
    const parsed = LoginRequestSchema.parse({
      email: ' Founder@Example.com ',
      password: 'Password123!',
    });
    expect(parsed.email).toBe('Founder@Example.com');
  });

  it('applies default cursor pagination limit', () => {
    const parsed = CursorPaginationQuerySchema.parse({});
    expect(parsed.limit).toBe(25);
  });

  it('exports English i18n dictionary', () => {
    expect(en.app.name).toBe('PainRadar');
  });
});
