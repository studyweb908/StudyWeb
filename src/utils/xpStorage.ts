import { useState, useEffect } from 'react';
import { supabase } from '../lib/supabase';
import { getActiveUserIdSync } from './userActivity';

export interface XpState {
  totalXp: number;
  todayXp: number;
  lastXpDate: string;
  history: Array<{ id: string; amount: number; reason: string; timestamp: number }>;
}

export interface FormattedXpStats {
  totalXp: number;
  todayXp: number;
  level: number;
  levelXpProgress: number;
  xpPerLevel: number;
  levelProgressPct: number;
}

const XP_PER_LEVEL = 250;

function getTodayDateKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function getXpStorageKey(userId?: string | null): string {
  const uid = userId || getActiveUserIdSync() || 'anonymous';
  return `studyweb_xp_v1_${uid}`;
}

export function loadXpState(userId?: string | null): XpState {
  const today = getTodayDateKey();
  const fallback: XpState = {
    totalXp: 0,
    todayXp: 0,
    lastXpDate: today,
    history: []
  };
  if (typeof window === 'undefined') return fallback;

  try {
    const raw = localStorage.getItem(getXpStorageKey(userId));
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    const totalXp = Math.max(0, Number(parsed?.totalXp) || 0);
    const isSameDay = parsed?.lastXpDate === today;
    const todayXp = isSameDay ? Math.max(0, Number(parsed?.todayXp) || 0) : 0;
    const history = Array.isArray(parsed?.history) ? parsed.history.slice(0, 30) : [];
    return {
      totalXp,
      todayXp,
      lastXpDate: today,
      history
    };
  } catch {
    return fallback;
  }
}

export function formatXpStats(state: XpState): FormattedXpStats {
  const level = Math.floor(state.totalXp / XP_PER_LEVEL) + 1;
  const levelXpProgress = state.totalXp % XP_PER_LEVEL;
  const levelProgressPct = Math.round((levelXpProgress / XP_PER_LEVEL) * 100);
  return {
    totalXp: state.totalXp,
    todayXp: state.todayXp,
    level,
    levelXpProgress,
    xpPerLevel: XP_PER_LEVEL,
    levelProgressPct
  };
}

export function getXpStats(userId?: string | null): FormattedXpStats {
  return formatXpStats(loadXpState(userId));
}

export function addXp(amount: number, reason: string, userId?: string | null): FormattedXpStats {
  const cleanAmount = Math.max(0, Math.round(Number(amount) || 0));
  const current = loadXpState(userId);
  if (cleanAmount <= 0 || typeof window === 'undefined') {
    return formatXpStats(current);
  }

  const today = getTodayDateKey();
  const nextState: XpState = {
    totalXp: current.totalXp + cleanAmount,
    todayXp: (current.lastXpDate === today ? current.todayXp : 0) + cleanAmount,
    lastXpDate: today,
    history: [
      {
        id: `xp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        amount: cleanAmount,
        reason,
        timestamp: Date.now()
      },
      ...current.history
    ].slice(0, 30)
  };

  try {
    localStorage.setItem(getXpStorageKey(userId), JSON.stringify(nextState));
  } catch {}

  const formatted = formatXpStats(nextState);

  try {
    window.dispatchEvent(
      new CustomEvent('studyweb-xp-updated', {
        detail: { ...formatted, delta: cleanAmount, reason }
      })
    );
  } catch {}

  // Best-effort cloud sync to user_metadata (merge monotonically so another device's XP is preserved)
  supabase.auth
    .getUser()
    .then(({ data }) => {
      const user = data?.user;
      if (user) {
        const cloud = user.user_metadata?.studyweb_xp_v1;
        const mergedTotalXp = Math.max(
          nextState.totalXp,
          (Number(cloud?.totalXp) || 0) + cleanAmount
        );
        const mergedTodayXp =
          cloud?.lastXpDate === today
            ? Math.max(nextState.todayXp, (Number(cloud?.todayXp) || 0) + cleanAmount)
            : nextState.todayXp;
        if (mergedTotalXp !== nextState.totalXp || mergedTodayXp !== nextState.todayXp) {
          const reconciled: XpState = {
            ...nextState,
            totalXp: mergedTotalXp,
            todayXp: mergedTodayXp
          };
          try {
            localStorage.setItem(getXpStorageKey(user.id), JSON.stringify(reconciled));
            window.dispatchEvent(
              new CustomEvent('studyweb-xp-updated', { detail: formatXpStats(reconciled) })
            );
          } catch {}
        }
        supabase.auth
          .updateUser({
            data: {
              studyweb_xp_v1: {
                totalXp: mergedTotalXp,
                todayXp: mergedTodayXp,
                lastXpDate: today
              }
            }
          })
          .catch(() => {});
      }
    })
    .catch(() => {});

  return formatted;
}

export async function hydrateXpFromCloud(): Promise<FormattedXpStats> {
  const local = loadXpState();
  try {
    const {
      data: { user }
    } = await supabase.auth.getUser();
    if (!user) return formatXpStats(local);

    const scopedLocal = loadXpState(user.id);
    const base = scopedLocal.totalXp >= local.totalXp ? scopedLocal : local;
    const cloud = user.user_metadata?.studyweb_xp_v1;
    const today = getTodayDateKey();
    const cloudTotal = Number(cloud?.totalXp) || 0;
    const cloudToday = cloud?.lastXpDate === today ? Number(cloud?.todayXp) || 0 : 0;

    if (cloud && (cloudTotal > base.totalXp || cloudToday > base.todayXp)) {
      const merged: XpState = {
        totalXp: Math.max(base.totalXp, cloudTotal),
        todayXp:
          cloud.lastXpDate === today
            ? Math.max(base.todayXp, cloudToday)
            : base.todayXp,
        lastXpDate: today,
        history: base.history
      };
      localStorage.setItem(getXpStorageKey(user.id), JSON.stringify(merged));
      const formatted = formatXpStats(merged);
      window.dispatchEvent(new CustomEvent('studyweb-xp-updated', { detail: formatted }));
      return formatted;
    }
    return formatXpStats(base);
  } catch {}
  return formatXpStats(local);
}

export function useXpStats(): FormattedXpStats {
  const [stats, setStats] = useState<FormattedXpStats>(() => getXpStats());

  useEffect(() => {
    const refresh = () => setStats(getXpStats());
    const syncFromCloud = () => {
      refresh();
      hydrateXpFromCloud().then((s) => setStats(s)).catch(() => {});
    };

    syncFromCloud();

    window.addEventListener('studyweb-xp-updated', refresh);
    window.addEventListener('studyweb_profile_updated', syncFromCloud);
    window.addEventListener('studyweb-login-success', syncFromCloud);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener('studyweb-xp-updated', refresh);
      window.removeEventListener('studyweb_profile_updated', syncFromCloud);
      window.removeEventListener('studyweb-login-success', syncFromCloud);
      window.removeEventListener('storage', refresh);
    };
  }, []);

  return stats;
}
