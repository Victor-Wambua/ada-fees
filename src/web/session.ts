import { useSyncExternalStore } from 'react';
import {
  ApiError,
  clearCsrf,
  guardian as guardianApi,
  restoreCsrf,
  setCsrf,
  setUnauthenticatedHandler,
  staff as staffApi,
} from './api.ts';
import { navigate } from './router.tsx';
import { S } from './strings.ts';

export interface StaffUser {
  kind: 'staff';
  id: number;
  name: string;
  role: 'bursar' | 'approver' | 'viewer';
}

interface State {
  staff: StaffUser | null;
  guardian: { name: string } | null;
  /** Staff and guardian sessions have been asked about once on this page load. */
  checked: boolean;
  notice: string;
}

let state: State = { staff: null, guardian: null, checked: false, notice: '' };
const listeners = new Set<() => void>();
const set = (patch: Partial<State>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};

export const useSession = (): State =>
  useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
  );

/** Asks the server whether the cookies the page holds still mean someone is signed in. Run once on start. */
export async function restoreSessions(): Promise<void> {
  restoreCsrf();
  const [s, g] = await Promise.all([
    staffApi.get<{ user: StaffUser; csrf: string }>('auth/session').then(
      (r) => {
        setCsrf('staff', r.csrf);
        return r.user;
      },
      () => null,
    ),
    guardianApi.get<{ csrf: string; guardian: { name: string } }>('guardian/session').then(
      (r) => {
        setCsrf('guardian', r.csrf);
        return r.guardian;
      },
      () => null,
    ),
  ]);
  set({ staff: s, guardian: g, checked: true });
}

export async function staffSignIn(username: string, pin: string): Promise<void> {
  const r = await staffApi.post<{ user: StaffUser; csrf: string }>('auth/login', { username, pin });
  setCsrf('staff', r.csrf);
  set({ staff: r.user, notice: '' });
}

export async function staffSignOut(notice = ''): Promise<void> {
  await staffApi.post('auth/logout').catch(() => undefined);
  clearCsrf('staff');
  set({ staff: null, notice });
  navigate('/office/signin');
}

export async function guardianSignIn(admission: string, phone: string): Promise<void> {
  const r = await guardianApi.post<{ csrf: string; guardian: { name: string } }>('guardian/login', {
    admission,
    phone,
  });
  setCsrf('guardian', r.csrf);
  set({ guardian: r.guardian });
}

export async function guardianSignOut(): Promise<void> {
  await guardianApi.post('guardian/logout').catch(() => undefined);
  clearCsrf('guardian');
  set({ guardian: null });
  navigate('/pay');
}

// A 401 from any call means the server no longer knows this session (it expired or was ended).
setUnauthenticatedHandler((kind) => {
  if (kind === 'staff' && state.staff) {
    clearCsrf('staff');
    set({ staff: null, notice: S.signin.ended });
    navigate('/office/signin');
  }
  if (kind === 'guardian' && state.guardian) {
    clearCsrf('guardian');
    set({ guardian: null });
    navigate('/pay');
  }
});

export const isApiError = (e: unknown): e is ApiError => e instanceof ApiError;
