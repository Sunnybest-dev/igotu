import { NextFunction, Request, RequestHandler, Response } from 'express';
import { z } from 'zod';

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** Express 4 ignores rejected promises, which would crash the process. Wrap every async route. */
export function route<R extends Request = Request>(
  fn: (req: R, res: Response) => Promise<unknown>
): RequestHandler {
  return (req, res, next) => { fn(req as R, res).catch(next); };
}

/** Parse untrusted input; a failure becomes a 400 in the error handler. */
export function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  return schema.parse(value ?? {});
}

export const uuid = z.uuid();

/** Read a UUID route parameter. A malformed ID cannot exist, so it is a 404. */
export function idParam(req: Request, name = 'id'): string {
  const result = uuid.safeParse(req.params[name]);
  if (!result.success) throw new HttpError(404, 'Not found');
  return result.data;
}

export function errorHandler(err: any, _req: Request, res: Response, next: NextFunction) {
  if (res.headersSent) return next(err);
  if (err instanceof z.ZodError) {
    return res.status(400).json({
      error: 'Invalid request',
      details: err.issues.map(i => ({ field: i.path.join('.'), message: i.message })),
    });
  }
  // Raised on purpose, so the message is written for users, even for a 503.
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  const status = Number.isInteger(err?.status) && err.status >= 400 && err.status < 600 ? err.status : 500;
  if (status >= 500) {
    // Database messages can contain personal data, so log only the code and location.
    console.error('Request failed', { code: err?.code, name: err?.name, at: String(err?.stack ?? '').split('\n').slice(1, 4) });
  }
  res.status(status).json({ error: status < 500 ? err.message : 'Internal server error' });
}
