/**
 * Dev JWT generator (Phase 02, local profile only).
 *
 * Produces a signed HS256 token for Postman using the SAME env the gateway
 * verifies against (JWT_SECRET / JWT_ISSUER / JWT_AUDIENCE). This is a local
 * development convenience — production tokens come from the organization's
 * identity provider, never from this script.
 *
 * Usage:
 *   npm run gen:token
 *   npm run gen:token -- --sub alice --roles moderation.user,moderation.tester
 */
import dotenv from 'dotenv';
dotenv.config();
import jwt from 'jsonwebtoken';

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const secret = process.env.JWT_SECRET;
if (!secret) {
  // eslint-disable-next-line no-console
  console.error('JWT_SECRET is not set. Copy .env.example to .env first.');
  process.exit(1);
}

const subject = arg('sub', 'dev-user');
const roles = arg('roles', 'moderation.user').split(',').map((r) => r.trim()).filter(Boolean);
const expiresIn = process.env.JWT_EXPIRES_IN || '1h';

const token = jwt.sign(
  { roles, applicationId: process.env.X_APPLICATION_ID || 'demo-app' },
  secret as string,
  {
    algorithm: 'HS256',
    subject,
    issuer: process.env.JWT_ISSUER,
    audience: process.env.JWT_AUDIENCE,
    expiresIn: expiresIn as jwt.SignOptions['expiresIn'],
  }
);

// eslint-disable-next-line no-console
console.log(token);
