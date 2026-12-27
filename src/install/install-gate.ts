import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { InstallState } from './install-state.service.js';

/**
 * Mounted at /api: until the app is set up, every API route but the install routes and the health check answers
 * 503 `install_required` (the web then opens /einrichtung).
 */
export function installGate(state: InstallState): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    if (state.done || req.path === '/health' || req.path === '/install' || req.path.startsWith('/install/')) {
      return next();
    }
    res
      .status(503)
      .json({ statusCode: 503, code: 'install_required', message: 'Die App ist noch nicht eingerichtet.' });
  };
}
