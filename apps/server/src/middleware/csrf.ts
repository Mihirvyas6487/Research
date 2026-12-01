import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../utils/errors.js';

export const CSRF_COOKIE_NAME = 'pr_csrf';
export const CSRF_HEADER_NAME = 'x-csrf-token';

export function requireCsrf(req: Request, _res: Response, next: NextFunction): void {
  const cookieToken = req.cookies?.[CSRF_COOKIE_NAME] as string | undefined;
  const headerToken = req.headers[CSRF_HEADER_NAME] as string | undefined;

  if (!cookieToken || !headerToken || cookieToken !== headerToken) {
    next(new AppError(403, 'CSRF_INVALID', 'Invalid or missing CSRF token'));
    return;
  }
  next();
}
