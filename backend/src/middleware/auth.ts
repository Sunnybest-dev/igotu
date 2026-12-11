import { NextFunction, Request, Response } from 'express';
import db from '../db';
import { hashToken } from '../lib/tokens';

export interface AuthRequest extends Request {
  userId?: string;
  sessionId?: string;
}

/** A login ends after this long without use. */
export const SESSION_IDLE_DAYS = 30;

/** Sessions live in the database, so a lost phone can be signed out immediately. */
export async function requireAuth(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const token = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1];
    if (!token) return res.status(401).json({ error: 'Unauthorized' });

    const session = await db('sessions')
      .where({ token_hash: hashToken(token) })
      .where('expires_at', '>', new Date())
      .first();
    if (!session) return res.status(401).json({ error: 'Session expired. Please sign in again.' });

    // Extend the session, at most once an hour to avoid a write on every request.
    if (Date.now() - new Date(session.last_used_at).getTime() > 3600_000) {
      await db('sessions').where({ id: session.id }).update({
        last_used_at: new Date(),
        expires_at: new Date(Date.now() + SESSION_IDLE_DAYS * 86400_000),
      });
    }
    req.userId = session.user_id;
    req.sessionId = session.id;
    next();
  } catch (err) { next(err); }
}
