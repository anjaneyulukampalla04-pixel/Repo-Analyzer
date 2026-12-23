import { verifyToken } from './tokenService.js';

export function handleAuth(req, res) {
  return verifyToken(req.headers.authorization);
}
