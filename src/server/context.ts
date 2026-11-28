import { AppError } from '../shared/errors.ts';
import type { Clock } from '../shared/time.ts';
import type { Db } from './db/types.ts';
import type { GatewayClient, GatewayMode } from './gateway/types.ts';

export type Role = 'bursar' | 'approver' | 'viewer';

export type Actor =
  | { kind: 'staff'; id: number; name: string; role: Role }
  | { kind: 'guardian'; id: number; name: string }
  | { kind: 'system'; name: string };

export interface Config {
  /** scrypt cost; lowered in tests only. */
  scryptN: number;
  /** Cost of the staff lockout ladder, in seconds: 60, 120, 240 ... capped at one hour. */
  lockBaseSec: number;
  sessionIdleMs: number;
  sessionMaxMs: number;
  guardianIdleMs: number;
  guardianMaxMs: number;
  /** Smallest gap between two asks of the gateway for the same payment. */
  pollMinGapMs: number;
  /** The gateway says a prompt lasts 90 s (mock) or 150 s (sandbox); after this the request is given up on. */
  requestWindowMs: number;
  /** Sandbox charge. KES 1, flat. */
  sandboxCharge: number;
  /** Largest body the API reads, in bytes. */
  maxBodyBytes: number;
}

export const DEFAULT_CONFIG: Config = {
  scryptN: 16_384,
  lockBaseSec: 60,
  sessionIdleMs: 30 * 60_000,
  sessionMaxMs: 12 * 3_600_000,
  guardianIdleMs: 15 * 60_000,
  guardianMaxMs: 60 * 60_000,
  pollMinGapMs: 1_200,
  requestWindowMs: 15 * 60_000,
  sandboxCharge: 1,
  maxBodyBytes: 1_100_000,
};

export type GatewayRegistry = Record<GatewayMode, GatewayClient>;

export interface Ctx {
  db: Db;
  clock: Clock;
  cfg: Config;
  gateways: GatewayRegistry;
}

export function requireStaff(actor: Actor, roles: readonly Role[]): Extract<Actor, { kind: 'staff' }> {
  if (actor.kind !== 'staff') throw new AppError('unauthenticated', 'Sign in to continue.');
  if (!roles.includes(actor.role)) {
    throw new AppError('forbidden', 'Your role cannot do this. Ask a colleague who can.');
  }
  return actor;
}

export function requireGuardian(actor: Actor): Extract<Actor, { kind: 'guardian' }> {
  if (actor.kind !== 'guardian') throw new AppError('unauthenticated', 'Open your balance first.');
  return actor;
}

export const SYSTEM: Actor = { kind: 'system', name: 'system' };

export const actorLabel = (a: Actor): string => (a.kind === 'system' ? 'system' : `${a.kind}:${a.name}`);
export const actorId = (a: Actor): number | null => (a.kind === 'system' ? null : a.id);
