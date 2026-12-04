import express from "express";
import { createClient } from "@supabase/supabase-js";

export interface DailyStudyRecord {
  date: string; // YYYY-MM-DD in user's timezone
  qualifyingTargetMinutes: number;
  completedSeconds: number;
  completedMinutes: number;
  qualified: boolean;
  qualifiedAt?: string | null;
  celebratedAt?: string | null;
  activityBreakdown: Record<string, number>; // seconds per activity type
}

export interface StreakAchievementRecord {
  badgeId: string;
  badgeName: string;
  description: string;
  requiredDays: number;
  unlocked: boolean;
  unlockedAt?: string | null;
}

export interface UserStreakServerState {
  userId: string;
  dailyGoalMinutes: number;
  timezone: string;
  soundEnabled: boolean;
  animationsEnabled: boolean;
  currentStreak: number;
  longestStreak: number;
  longestStreakDate: string | null;
  lastHeartbeatEpochMs: number;
  lastHydratedAt?: number;
  dailyLogs: Record<string, DailyStudyRecord>; // keyed by YYYY-MM-DD
  unlockedAchievements: Record<string, string>; // badgeId -> ISO unlockedAt
}

export const STREAK_MILESTONE_BADGES: Array<{
  badgeId: string;
  badgeName: string;
  description: string;
  requiredDays: number;
}> = [
  {
    badgeId: "first-spark",
    badgeName: "First Spark",
    description: "Complete your daily study goal for the very first day.",
    requiredDays: 1,
  },
  {
    badgeId: "momentum-3",
    badgeName: "3-Day Momentum",
    description: "Maintain a 3-day consecutive study streak.",
    requiredDays: 3,
  },
  {
    badgeId: "discipline-7",
    badgeName: "7-Day Discipline",
    description: "Complete a full week of uninterrupted daily study goals.",
    requiredDays: 7,
  },
  {
    badgeId: "focus-14",
    badgeName: "14-Day Focus",
    description: "Reach two full weeks of consistent daily study mastery.",
    requiredDays: 14,
  },
  {
    badgeId: "champion-30",
    badgeName: "30-Day Champion",
    description: "Achieve a 30-day streak of sustained academic excellence.",
    requiredDays: 30,
  },
  {
    badgeId: "consistency-60",
    badgeName: "60-Day Consistency",
    description: "Two months of relentless daily learning discipline.",
    requiredDays: 60,
  },
  {
    badgeId: "legend-100",
    badgeName: "100-Day Legend",
    description: "Join the top tier of scholars with a 100-day study streak.",
    requiredDays: 100,
  },
];

export const ALLOWED_DAILY_GOALS = [15, 30, 45, 60, 90, 120, 180, 240];

// Server-side in-memory authoritative cache backed by Supabase persistence
const userStreakStore = new Map<string, UserStreakServerState>();

export function clearServerUserStreakData(userId: string): void {
  if (!userId) return;
  userStreakStore.delete(userId);
}

const DEFAULT_SUPABASE_URL = "https://fzutrlzeyystbaiueker.supabase.co";
const DEFAULT_SUPABASE_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZ6dXRybHpleXlzdGJhaXVla2VyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODMzOTg1MDMsImV4cCI6MjA5ODk3NDUwM30.usJ97CqSdQOAhYC8nXGvKg42xiKrjsmlJiGSTIYSLF4";

function sanitizeBearerHeader(authHeader?: string): string | undefined {
  if (!authHeader || typeof authHeader !== "string" || authHeader.length >= 48000) return undefined;
  if (process.env.SUPABASE_SERVICE_ROLE_KEY) return undefined;
  const trimmed = authHeader.trim();
  const token = trimmed.replace(/^Bearer\s+/i, "").trim();
  if (!token || token === "undefined" || token === "null") return undefined;
  const parts = token.split(".");
  if (parts.length !== 3) return undefined;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    if (payload && typeof payload.exp === "number" && payload.exp * 1000 <= Date.now() + 10_000) {
      return undefined;
    }
  } catch {
    return undefined;
  }
  return /^Bearer\s+/i.test(trimmed) ? trimmed : `Bearer ${token}`;
}

function getSupabaseForRequest(authHeader?: string) {
  const supabaseUrl =
    process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL;
  const supabaseKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    DEFAULT_SUPABASE_KEY;
  if (!supabaseUrl || !supabaseKey) return null;
  const safeAuth = sanitizeBearerHeader(authHeader);
  const options = safeAuth ? { global: { headers: { Authorization: safeAuth } } } : {};
  return createClient(supabaseUrl, supabaseKey, options);
}

export function sanitizeTimezone(tz?: string): string {
  if (!tz || typeof tz !== "string") return "UTC";
  try {
    Intl.DateTimeFormat("en-CA", { timeZone: tz.trim() }).format(new Date());
    return tz.trim();
  } catch {
    return "UTC";
  }
}

export function getDateStringInTimezone(date: Date = new Date(), timezone = "UTC"): string {
  const safeTz = sanitizeTimezone(timezone);
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: safeTz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);
    const y = parts.find((p) => p.type === "year")?.value;
    const m = parts.find((p) => p.type === "month")?.value;
    const d = parts.find((p) => p.type === "day")?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {}
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function stepDateString(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yr = dt.getUTCFullYear();
  const mo = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const da = String(dt.getUTCDate()).padStart(2, "0");
  return `${yr}-${mo}-${da}`;
}

export function computeStreaksFromDailyLogs(
  dailyLogs: Record<string, DailyStudyRecord>,
  todayStr: string,
  prevLongestStreak = 0,
  prevLongestDate: string | null = null
): {
  currentStreak: number;
  longestStreak: number;
  longestStreakDate: string | null;
  qualifiedToday: boolean;
} {
  const qualifiedDates = Object.values(dailyLogs)
    .filter((log) => log.qualified)
    .map((log) => log.date)
    .sort();

  const qualifiedSet = new Set(qualifiedDates);
  const qualifiedToday = qualifiedSet.has(todayStr);

  // 1. Strict continuous consecutive days immediately before today across month/year boundaries
  // If any single day is missed/broken (e.g., yesterday was not qualified), priorDays is 0 and the streak is broken.
  let priorDays = 0;
  let cursor = stepDateString(todayStr, -1);
  while (qualifiedSet.has(cursor)) {
    priorDays += 1;
    cursor = stepDateString(cursor, -1);
  }

  const currentStreak = qualifiedToday ? priorDays + 1 : priorDays;

  // 2. Longest streak across all historical dates
  let longestStreak = Math.max(prevLongestStreak, currentStreak);
  let longestStreakDate = prevLongestDate;

  if (currentStreak >= longestStreak && currentStreak > 0) {
    longestStreak = currentStreak;
    longestStreakDate = qualifiedToday ? todayStr : stepDateString(todayStr, -1);
  }

  let run = 0;
  let prevDate: string | null = null;
  for (const dStr of qualifiedDates) {
    if (!prevDate || stepDateString(prevDate, 1) === dStr) {
      run += 1;
    } else {
      run = 1;
    }
    if (run > longestStreak) {
      longestStreak = run;
      longestStreakDate = dStr;
    }
    prevDate = dStr;
  }

  return {
    currentStreak,
    longestStreak,
    longestStreakDate,
    qualifiedToday,
  };
}

function getOrCreateUserState(userId: string, timezone = "UTC"): UserStreakServerState {
  const existing = userStreakStore.get(userId);
  if (existing) {
    if (timezone && timezone !== "UTC") {
      existing.timezone = sanitizeTimezone(timezone);
    }
    return existing;
  }

  const initial: UserStreakServerState = {
    userId,
    dailyGoalMinutes: 60,
    timezone: sanitizeTimezone(timezone),
    soundEnabled: true,
    animationsEnabled: true,
    currentStreak: 0,
    longestStreak: 0,
    longestStreakDate: null,
    lastHeartbeatEpochMs: 0,
    dailyLogs: {},
    unlockedAchievements: {},
  };
  userStreakStore.set(userId, initial);
  return initial;
}

function extractSubFromBearer(authHeader?: string): string | undefined {
  if (!authHeader || typeof authHeader !== "string") return undefined;
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  const parts = token.split(".");
  if (parts.length < 2) return undefined;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    if (payload && typeof payload.sub === "string" && payload.sub.trim()) {
      return payload.sub.trim();
    }
  } catch {
    // ignore decode errors
  }
  return undefined;
}

async function resolveAuthenticatedUser(
  req: express.Request
): Promise<{ userId: string; supabase: any | null; userMeta: Record<string, any> }> {
  const authHeader = req.headers.authorization;
  const supabase = getSupabaseForRequest(authHeader);

  if (supabase && authHeader && authHeader.startsWith("Bearer ")) {
    try {
      const { data, error } = await supabase.auth.getUser();
      if (!error && data?.user?.id) {
        return {
          userId: data.user.id,
          supabase,
          userMeta: data.user.user_metadata || {},
        };
      }
    } catch {}
  }

  const decodedSub = extractSubFromBearer(authHeader);
  const fallbackUserId = String(
    req.body?.userId || req.query?.userId || req.headers["x-studyweb-user-id"] || decodedSub || "local-scholar"
  ).trim();
  return {
    userId: fallbackUserId || "local-scholar",
    supabase,
    userMeta: {},
  };
}

const MISSING_STREAK_TABLES_COOLDOWN_MS = 10 * 60_000;
const missingTableUntil = new Map<string, number>();

function isTableTemporarilyUnavailable(table: string): boolean {
  return (missingTableUntil.get(table) || 0) > Date.now();
}

function recordStreakTableResult<T extends { error?: any }>(table: string, res: T): T {
  const err = res?.error;
  if (
    err &&
    (err.code === "PGRST205" ||
      err.code === "42P01" ||
      /could not find the table|does not exist/i.test(String(err.message || "")))
  ) {
    missingTableUntil.set(table, Date.now() + MISSING_STREAK_TABLES_COOLDOWN_MS);
  }
  return res;
}

async function hydrateStateFromSupabaseIfNeeded(
  state: UserStreakServerState,
  supabase: any | null,
  userMeta: Record<string, any>,
  forceRefresh = false
): Promise<void> {
  if (!supabase || state.userId === "local-scholar") return;
  const hasLogs = Object.keys(state.dailyLogs).length > 0;
  const isFresh =
    typeof state.lastHydratedAt === "number" && Date.now() - state.lastHydratedAt < 10_000;
  if (!forceRefresh && hasLogs && isFresh) return;

  try {
    const todayStr = getDateStringInTimezone(new Date(), state.timezone);

    // Fetch authoritative streak settings, profile summary, and daily logs in parallel (skipping tables known missing)
    const [settingsRes, profRes, logsRes] = await Promise.allSettled([
      isTableTemporarilyUnavailable("study_streak_settings")
        ? Promise.resolve({ data: null, error: null })
        : supabase
            .from("study_streak_settings")
            .select("*")
            .eq("user_id", state.userId)
            .maybeSingle()
            .then((r: any) => recordStreakTableResult("study_streak_settings", r)),
      supabase
        .from("profiles")
        .select("*")
        .eq("id", state.userId)
        .maybeSingle(),
      isTableTemporarilyUnavailable("study_daily_logs")
        ? Promise.resolve({ data: null, error: null })
        : supabase
            .from("study_daily_logs")
            .select("*")
            .eq("user_id", state.userId)
            .order("study_date", { ascending: false })
            .limit(730)
            .then((r: any) => recordStreakTableResult("study_daily_logs", r)),
    ]);

    const settingsRow =
      settingsRes.status === "fulfilled" && !settingsRes.value.error
        ? settingsRes.value.data
        : null;
    const profRow =
      profRes.status === "fulfilled" && !profRes.value.error ? profRes.value.data : null;
    const logRows =
      logsRes.status === "fulfilled" && !logsRes.value.error ? logsRes.value.data : null;

    if (settingsRow) {
      if (Number(settingsRow.daily_goal_minutes) >= 5) {
        state.dailyGoalMinutes = Number(settingsRow.daily_goal_minutes);
      }
      if (settingsRow.timezone) {
        state.timezone = sanitizeTimezone(settingsRow.timezone);
      }
      if (typeof settingsRow.sound_enabled === "boolean") {
        state.soundEnabled = settingsRow.sound_enabled;
      }
      if (typeof settingsRow.animations_enabled === "boolean") {
        state.animationsEnabled = settingsRow.animations_enabled;
      }
      state.longestStreak = Math.max(state.longestStreak, Number(settingsRow.longest_streak) || 0);
      if (settingsRow.longest_streak_date) {
        state.longestStreakDate = String(settingsRow.longest_streak_date);
      }
    }

    let savedProfileStreak = 0;
    if (profRow) {
      if (!settingsRow && Number(profRow.daily_goal_minutes) >= 5) {
        state.dailyGoalMinutes = Number(profRow.daily_goal_minutes);
      }
      savedProfileStreak = Math.max(
        0,
        Number(profRow.streak) || 0,
        Number(profRow.streak_days) || 0,
        Number(profRow.current_streak) || 0
      );
      state.longestStreak = Math.max(state.longestStreak, Number(profRow.longest_streak) || 0);

      // Reconcile today's study_hours from public.profiles when updated today
      let profUpdatedToday = false;
      if (profRow.updated_at) {
        const dt = new Date(profRow.updated_at);
        if (!isNaN(dt.getTime())) {
          profUpdatedToday = getDateStringInTimezone(dt, state.timezone) === todayStr;
        }
      }
      const profHours = Number(profRow.study_hours);
      if (profUpdatedToday && Number.isFinite(profHours) && profHours > 0) {
        const profSecs = Math.round(profHours * 3600);
        const existingToday = state.dailyLogs[todayStr];
        const mergedTodaySecs = Math.max(existingToday?.completedSeconds || 0, profSecs);
        const targetMins = existingToday?.qualifyingTargetMinutes || state.dailyGoalMinutes;
        const qual = Boolean(existingToday?.qualified || Math.floor(mergedTodaySecs / 60) >= targetMins);
        state.dailyLogs[todayStr] = {
          date: todayStr,
          qualifyingTargetMinutes: targetMins,
          completedSeconds: mergedTodaySecs,
          completedMinutes: Math.floor(mergedTodaySecs / 60),
          qualified: qual,
          qualifiedAt: existingToday?.qualifiedAt || (qual ? new Date().toISOString() : null),
          celebratedAt: existingToday?.celebratedAt || null,
          activityBreakdown: existingToday?.activityBreakdown || { workspace: mergedTodaySecs },
        };
      }
    }

    // 2. Merge study_daily_logs rows monotonically (never clobber higher accumulated seconds)
    if (Array.isArray(logRows) && logRows.length > 0) {
      for (const r of logRows) {
        if (!r || typeof r.study_date !== "string") continue;
        const dStr = String(r.study_date);
        const existing = state.dailyLogs[dStr];
        const dbSecs = Number(r.completed_seconds) || 0;
        const mergedSecs = Math.max(existing?.completedSeconds || 0, dbSecs);
        const targetMins =
          existing?.qualifyingTargetMinutes ||
          Number(r.qualifying_target_minutes) ||
          state.dailyGoalMinutes;
        const qual = Boolean(existing?.qualified || r.qualified || Math.floor(mergedSecs / 60) >= targetMins);

        const mergedBreakdown: Record<string, number> = {
          ...(r.activity_breakdown && typeof r.activity_breakdown === "object" ? r.activity_breakdown : {}),
        };
        if (existing?.activityBreakdown) {
          for (const [k, v] of Object.entries(existing.activityBreakdown)) {
            mergedBreakdown[k] = Math.max(Number(mergedBreakdown[k]) || 0, Number(v) || 0);
          }
        }

        state.dailyLogs[dStr] = {
          date: dStr,
          qualifyingTargetMinutes: targetMins,
          completedSeconds: mergedSecs,
          completedMinutes: Math.floor(mergedSecs / 60),
          qualified: qual,
          qualifiedAt: existing?.qualifiedAt || r.qualified_at || (qual ? new Date().toISOString() : null),
          celebratedAt: existing?.celebratedAt || r.celebrated_at || null,
          activityBreakdown: mergedBreakdown,
        };
      }
    }

    state.lastHydratedAt = Date.now();

    // 3. Reconcile with user_metadata.study_stats and public.profiles
    const metaStats = userMeta?.study_stats || {};
    if (Number(userMeta?.daily_goal_minutes) >= 5 && !settingsRow) {
      state.dailyGoalMinutes = Number(userMeta.daily_goal_minutes);
    } else if (Number(metaStats?.dailyGoalMinutes) >= 5 && !settingsRow) {
      state.dailyGoalMinutes = Number(metaStats.dailyGoalMinutes);
    }

    if (typeof metaStats?.soundEnabled === "boolean" && !settingsRow) {
      state.soundEnabled = metaStats.soundEnabled;
    }
    if (typeof metaStats?.animationsEnabled === "boolean" && !settingsRow) {
      state.animationsEnabled = metaStats.animationsEnabled;
    }
    if (metaStats?.timezone && !settingsRow) {
      state.timezone = sanitizeTimezone(metaStats.timezone);
    }

    const metaCompletedDates = [
      ...(Array.isArray(metaStats?.completedRoutineDates) ? metaStats.completedRoutineDates : []),
      ...(Array.isArray(metaStats?.celebratedDates) ? metaStats.celebratedDates : []),
    ];

    for (const dStr of metaCompletedDates) {
      if (typeof dStr === "string" && /^\d{4}-\d{2}-\d{2}$/.test(dStr.trim())) {
        const cleanDate = dStr.trim();
        const existing = state.dailyLogs[cleanDate];
        const targetMins =
          metaStats?.historicalTargets?.[cleanDate] ||
          existing?.qualifyingTargetMinutes ||
          state.dailyGoalMinutes;
        const secs =
          cleanDate === metaStats.lastActiveDate && Number(metaStats.todaySeconds) > 0
            ? Math.max(existing?.completedSeconds || 0, Number(metaStats.todaySeconds), targetMins * 60)
            : Math.max(existing?.completedSeconds || 0, targetMins * 60);
        state.dailyLogs[cleanDate] = {
          date: cleanDate,
          qualifyingTargetMinutes: targetMins,
          completedSeconds: secs,
          completedMinutes: Math.floor(secs / 60),
          qualified: true,
          qualifiedAt: existing?.qualifiedAt || new Date().toISOString(),
          celebratedAt:
            existing?.celebratedAt ||
            (Array.isArray(metaStats?.celebratedDates) &&
            metaStats.celebratedDates.includes(cleanDate)
              ? new Date().toISOString()
              : null),
          activityBreakdown: existing?.activityBreakdown || { workspace: secs },
        };
      }
    }

    if (metaStats?.lastActiveDate && Number(metaStats?.todaySeconds) > 0) {
      const lastDate = String(metaStats.lastActiveDate).trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(lastDate)) {
        const existingDay = state.dailyLogs[lastDate];
        const mergedSecs = Math.max(
          existingDay?.completedSeconds || 0,
          Number(metaStats.todaySeconds) || 0
        );
        const targetMins =
          metaStats?.historicalTargets?.[lastDate] ||
          existingDay?.qualifyingTargetMinutes ||
          state.dailyGoalMinutes;
        const isQual = existingDay?.qualified || Math.floor(mergedSecs / 60) >= targetMins;
        if (lastDate === todayStr || isQual || mergedSecs > 0) {
          state.dailyLogs[lastDate] = {
            date: lastDate,
            qualifyingTargetMinutes: targetMins,
            completedSeconds: mergedSecs,
            completedMinutes: Math.floor(mergedSecs / 60),
            qualified: isQual,
            qualifiedAt:
              existingDay?.qualifiedAt || (isQual ? new Date().toISOString() : null),
            celebratedAt: existingDay?.celebratedAt || null,
            activityBreakdown: existingDay?.activityBreakdown || { workspace: mergedSecs },
          };
        }
      }
    }

    const targetKnownStreak = Math.max(
      savedProfileStreak,
      Number(metaStats?.currentStreak) || 0,
      Number(settingsRow?.current_streak) || 0
    );
    const qualifiedLogDates = Object.values(state.dailyLogs)
      .filter((l) => l.qualified)
      .map((l) => l.date)
      .sort();
    const yesterdayStr = stepDateString(todayStr, -1);
    const lastActiveMetaDate =
      typeof metaStats?.lastActiveDate === "string" ? metaStats.lastActiveDate.trim() : "";

    // Only backfill legacy integer streak when there are no historical date logs yet AND the user's last active date was yesterday or today (never across a broken day!)
    if (
      targetKnownStreak > 0 &&
      qualifiedLogDates.length === 0 &&
      (lastActiveMetaDate === yesterdayStr || lastActiveMetaDate === todayStr)
    ) {
      let cursor = yesterdayStr;
      for (let i = 0; i < targetKnownStreak; i++) {
        if (!state.dailyLogs[cursor] || !state.dailyLogs[cursor].qualified) {
          const tMins =
            metaStats?.historicalTargets?.[cursor] || state.dailyGoalMinutes;
          state.dailyLogs[cursor] = {
            date: cursor,
            qualifyingTargetMinutes: tMins,
            completedSeconds: tMins * 60,
            completedMinutes: tMins,
            qualified: true,
            qualifiedAt: new Date().toISOString(),
            celebratedAt: null,
            activityBreakdown: { workspace: tMins * 60 },
          };
        }
        cursor = stepDateString(cursor, -1);
      }
    }
  } catch {}
}

function buildClientPayload(state: UserStreakServerState, newlyQualifiedToday = false) {
  const todayStr = getDateStringInTimezone(new Date(), state.timezone);

  // Ensure today's entry exists in dailyLogs
  if (!state.dailyLogs[todayStr]) {
    state.dailyLogs[todayStr] = {
      date: todayStr,
      qualifyingTargetMinutes: state.dailyGoalMinutes,
      completedSeconds: 0,
      completedMinutes: 0,
      qualified: false,
      qualifiedAt: null,
      celebratedAt: null,
      activityBreakdown: {},
    };
  }

  const todayRecord = state.dailyLogs[todayStr];
  const { currentStreak, longestStreak, longestStreakDate, qualifiedToday } =
    computeStreaksFromDailyLogs(
      state.dailyLogs,
      todayStr,
      state.longestStreak,
      state.longestStreakDate
    );

  state.currentStreak = currentStreak;
  state.longestStreak = longestStreak;
  state.longestStreakDate = longestStreakDate;

  // Evaluate milestone achievements
  for (const badge of STREAK_MILESTONE_BADGES) {
    if (longestStreak >= badge.requiredDays && !state.unlockedAchievements[badge.badgeId]) {
      state.unlockedAchievements[badge.badgeId] =
        longestStreakDate || todayStr || new Date().toISOString();
    }
  }

  const achievements: StreakAchievementRecord[] = STREAK_MILESTONE_BADGES.map((b) => ({
    badgeId: b.badgeId,
    badgeName: b.badgeName,
    description: b.description,
    requiredDays: b.requiredDays,
    unlocked: Boolean(state.unlockedAchievements[b.badgeId]) || longestStreak >= b.requiredDays,
    unlockedAt: state.unlockedAchievements[b.badgeId] || null,
  }));

  // Build weekly 7-day calendar (MON - SUN) in user's timezone
  const [ty, tm, td] = todayStr.split("-").map(Number);
  const todayUtcDate = new Date(Date.UTC(ty, tm - 1, td));
  const dow = todayUtcDate.getUTCDay(); // 0=Sun..6=Sat
  const diffToMon = (dow === 0 ? -6 : 1) - dow;
  const monLabels = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];
  const shortLabels = ["M", "T", "W", "T", "F", "S", "S"];

  const weeklyDays = monLabels.map((fullLabel, idx) => {
    const dStr = stepDateString(todayStr, diffToMon + idx);
    const [, , dayNumStr] = dStr.split("-");
    const log = state.dailyLogs[dStr];
    const isToday = dStr === todayStr;
    const isFuture = dStr > todayStr;
    return {
      label: shortLabels[idx],
      fullLabel,
      dateStr: dStr,
      dayNumber: Number(dayNumStr),
      completed: Boolean(log?.qualified),
      completedMinutes: log ? log.completedMinutes : 0,
      targetMinutes: log ? log.qualifyingTargetMinutes : state.dailyGoalMinutes,
      isToday,
      isFuture,
    };
  });

  // Compute aggregate statistics
  const allLogs = Object.values(state.dailyLogs);
  const totalStudyDays = allLogs.filter((l) => l.completedMinutes > 0 || l.qualified).length;
  const totalStudySeconds = allLogs.reduce((acc, l) => acc + (l.completedSeconds || 0), 0);
  const totalStudyHours = Number((totalStudySeconds / 3600).toFixed(1));
  const dailyAverageMinutes =
    totalStudyDays > 0 ? Math.round(totalStudySeconds / 60 / totalStudyDays) : 0;

  const currentYearMonth = todayStr.slice(0, 7); // YYYY-MM
  const monthlyCompletedGoals = allLogs.filter(
    (l) => l.date.startsWith(currentYearMonth) && l.qualified
  ).length;

  const shouldTriggerCelebration =
    newlyQualifiedToday && qualifiedToday && !todayRecord.celebratedAt;

  return {
    userId: state.userId,
    todayDate: todayStr,
    dailyGoalMinutes: state.dailyGoalMinutes,
    todayTargetMinutes: todayRecord.qualifyingTargetMinutes,
    todayCompletedSeconds: todayRecord.completedSeconds,
    todayCompletedMinutes: todayRecord.completedMinutes,
    todayRemainingMinutes: Math.max(
      0,
      todayRecord.qualifyingTargetMinutes - todayRecord.completedMinutes
    ),
    qualifiedToday,
    celebratedToday: Boolean(todayRecord.celebratedAt),
    shouldTriggerCelebration,
    currentStreak,
    longestStreak,
    longestStreakDate,
    soundEnabled: state.soundEnabled,
    animationsEnabled: state.animationsEnabled,
    timezone: state.timezone,
    weeklyDays,
    achievements,
    statistics: {
      totalStudyDays,
      currentStreak,
      longestStreak,
      totalStudyHours,
      totalStudySeconds,
      dailyAverageMinutes,
      monthlyCompletedGoals,
    },
    dailyLogs: state.dailyLogs,
  };
}

async function persistStreakStateToSupabase(
  supabase: any | null,
  userId: string,
  state: UserStreakServerState,
  payload: ReturnType<typeof buildClientPayload>,
  options?: {
    dateStr?: string;
    heartbeat?: {
      sessionId: string;
      activityType: string;
      subject: string;
      durationSeconds: number;
    };
  }
): Promise<void> {
  if (!supabase || userId === "local-scholar") return;
  const nowIso = new Date().toISOString();
  const targetDate = options?.dateStr || payload.todayDate;
  const dateLog = state.dailyLogs[targetDate];
  const todaySecs = state.dailyLogs[payload.todayDate]?.completedSeconds || 0;
  const todayHoursLogged = Math.round((todaySecs / 3600) * 100) / 100;

  const ops: Promise<any>[] = [
    (async () => {
      const { error } = await supabase
        .from("profiles")
        .update({
          daily_goal_minutes: state.dailyGoalMinutes,
          streak: payload.currentStreak,
          longest_streak: payload.longestStreak,
          longest_streak_date: payload.longestStreakDate,
          study_hours: todayHoursLogged,
          total_study_seconds: payload.statistics.totalStudySeconds,
          timezone: state.timezone,
          updated_at: nowIso,
        })
        .eq("id", userId);
      if (error) {
        const { error: fallbackErr } = await supabase
          .from("profiles")
          .update({
            study_hours: todayHoursLogged,
            streak_days: payload.currentStreak,
            daily_goal_minutes: state.dailyGoalMinutes,
            updated_at: nowIso,
          })
          .eq("id", userId);
        if (fallbackErr) {
          await supabase
            .from("profiles")
            .update({
              study_hours: todayHoursLogged,
              updated_at: nowIso,
            })
            .eq("id", userId);
        }
      }
    })(),
  ];

  if (!isTableTemporarilyUnavailable("study_streak_settings")) {
    ops.push(
      Promise.resolve(
        supabase.from("study_streak_settings").upsert(
          {
            user_id: userId,
            daily_goal_minutes: state.dailyGoalMinutes,
            timezone: state.timezone,
            sound_enabled: state.soundEnabled,
            animations_enabled: state.animationsEnabled,
            current_streak: payload.currentStreak,
            longest_streak: payload.longestStreak,
            longest_streak_date: payload.longestStreakDate,
            total_study_seconds: payload.statistics.totalStudySeconds,
            total_study_days: payload.statistics.totalStudyDays,
            updated_at: nowIso,
          },
          { onConflict: "user_id" }
        )
      ).then((r: any) => recordStreakTableResult("study_streak_settings", r))
    );
  }

  if (dateLog && !isTableTemporarilyUnavailable("study_daily_logs")) {
    ops.push(
      Promise.resolve(
        supabase.from("study_daily_logs").upsert(
          {
            user_id: userId,
            study_date: targetDate,
            qualifying_target_minutes: dateLog.qualifyingTargetMinutes,
            completed_seconds: dateLog.completedSeconds,
            completed_minutes: dateLog.completedMinutes,
            qualified: dateLog.qualified,
            qualified_at: dateLog.qualifiedAt,
            celebrated_at: dateLog.celebratedAt,
            activity_breakdown: dateLog.activityBreakdown,
            updated_at: nowIso,
          },
          { onConflict: "user_id,study_date" }
        )
      ).then((r: any) => recordStreakTableResult("study_daily_logs", r))
    );
  }

  if (
    options?.heartbeat &&
    options.heartbeat.durationSeconds > 0 &&
    options.heartbeat.durationSeconds <= 120 &&
    !isTableTemporarilyUnavailable("study_activity_heartbeats")
  ) {
    const allowedActivities = ["tutor", "workspace", "notes", "flashcards", "quiz", "pdf", "study-session"];
    const act = allowedActivities.includes(options.heartbeat.activityType)
      ? options.heartbeat.activityType
      : "workspace";
    ops.push(
      Promise.resolve(
        supabase.from("study_activity_heartbeats").insert({
          user_id: userId,
          session_id: options.heartbeat.sessionId || "web-session",
          activity_type: act,
          subject: options.heartbeat.subject || "General Study",
          duration_seconds: options.heartbeat.durationSeconds,
          study_date: targetDate,
        })
      ).then((r: any) => recordStreakTableResult("study_activity_heartbeats", r))
    );
  }

  await Promise.allSettled(ops);
}

export const streakRouter = express.Router();

// GET /api/streaks/status — Retrieve authoritative streak state, weekly calendar, achievements, and stats from backend/database
streakRouter.get("/status", async (req, res) => {
  try {
    const { userId, supabase, userMeta } = await resolveAuthenticatedUser(req);
    const clientTz = sanitizeTimezone(String(req.query.timezone || "UTC"));
    const state = getOrCreateUserState(userId, clientTz);
    await hydrateStateFromSupabaseIfNeeded(state, supabase, userMeta, req.query.refresh === "1");

    const payload = buildClientPayload(state, false);
    return res.json({ success: true, streak: payload });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: err?.message || "Failed to load streak status",
    });
  }
});

// POST /api/streaks/heartbeat — Server-validated active study heartbeat
streakRouter.post("/heartbeat", async (req, res) => {
  try {
    const { userId, supabase, userMeta } = await resolveAuthenticatedUser(req);
    const clientTz = sanitizeTimezone(String(req.body?.timezone || "UTC"));
    const state = getOrCreateUserState(userId, clientTz);
    await hydrateStateFromSupabaseIfNeeded(state, supabase, userMeta);

    const now = Date.now();
    const rawSeconds = Number(req.body?.durationSeconds) || 0;
    const isManualSession = Boolean(req.body?.isManualSession);
    const activityType = String(req.body?.activityType || "workspace").toLowerCase();
    const subject = String(req.body?.subject || "General Study").trim() || "General Study";

    // Anti-duplication & server-side rate validation:
    // Automatic heartbeats cannot exceed 90 seconds per tick and cannot fire faster than real elapsed time
    let creditedSeconds = 0;
    if (isManualSession) {
      creditedSeconds = Math.max(0, Math.min(720 * 60, Math.round(rawSeconds)));
    } else {
      const elapsedSinceLastHeartbeatSec =
        state.lastHeartbeatEpochMs > 0
          ? Math.max(0, Math.round((now - state.lastHeartbeatEpochMs) / 1000))
          : 60;
      // Prevent duplicate concurrent tab heartbeats within <1s
      if (state.lastHeartbeatEpochMs > 0 && now - state.lastHeartbeatEpochMs < 800) {
        const payload = buildClientPayload(state, false);
        return res.json({ success: true, deduplicated: true, streak: payload });
      }
      const maxAllowedSec = Math.min(90, Math.max(15, elapsedSinceLastHeartbeatSec + 5));
      creditedSeconds = Math.max(0, Math.min(maxAllowedSec, Math.round(rawSeconds)));
      state.lastHeartbeatEpochMs = now;
    }

    const todayStr = getDateStringInTimezone(new Date(), state.timezone);

    if (!state.dailyLogs[todayStr]) {
      state.dailyLogs[todayStr] = {
        date: todayStr,
        qualifyingTargetMinutes: state.dailyGoalMinutes,
        completedSeconds: 0,
        completedMinutes: 0,
        qualified: false,
        qualifiedAt: null,
        celebratedAt: null,
        activityBreakdown: {},
      };
    }

    const todayLog = state.dailyLogs[todayStr];
    const wasQualified = todayLog.qualified;

    todayLog.completedSeconds += creditedSeconds;
    todayLog.completedMinutes = Math.floor(todayLog.completedSeconds / 60);
    todayLog.activityBreakdown[activityType] =
      (todayLog.activityBreakdown[activityType] || 0) + creditedSeconds;

    if (!todayLog.qualified && todayLog.completedMinutes >= todayLog.qualifyingTargetMinutes) {
      todayLog.qualified = true;
      todayLog.qualifiedAt = new Date().toISOString();
    }

    const newlyQualifiedToday = !wasQualified && todayLog.qualified;
    const payload = buildClientPayload(state, newlyQualifiedToday);

    // Persist synchronously before responding so immediate logins on other devices see exact updated totals
    if (newlyQualifiedToday || isManualSession || creditedSeconds >= 10) {
      await persistStreakStateToSupabase(supabase, userId, state, payload, {
        dateStr: todayStr,
        heartbeat: {
          sessionId: String(req.body?.sessionId || "web-session"),
          activityType,
          subject,
          durationSeconds: creditedSeconds,
        },
      });
    }

    return res.json({
      success: true,
      creditedSeconds,
      newlyQualifiedToday,
      streak: payload,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: err?.message || "Failed to process study heartbeat",
    });
  }
});

export function setServerUserDailyGoal(userId: string, dailyGoalMinutes: number): void {
  if (!userId || userId === "local-scholar") return;
  const cleanGoal = Math.max(5, Math.min(720, Math.round(Number(dailyGoalMinutes) || 60)));
  const state = getOrCreateUserState(userId);
  state.dailyGoalMinutes = cleanGoal;
  const todayStr = getDateStringInTimezone(new Date(), state.timezone);
  const todayLog = state.dailyLogs[todayStr];
  if (todayLog && !todayLog.qualified) {
    todayLog.qualifyingTargetMinutes = cleanGoal;
    if (todayLog.completedMinutes >= cleanGoal) {
      todayLog.qualified = true;
      todayLog.qualifiedAt = new Date().toISOString();
    }
  }
}

export function getServerUserDailyGoal(userId: string): number | undefined {
  if (!userId || userId === "local-scholar") return undefined;
  const existing = userStreakStore.get(userId);
  return existing?.dailyGoalMinutes;
}

// POST /api/streaks/settings — Update daily study goal, sound, animation, and timezone settings
streakRouter.post("/settings", async (req, res) => {
  try {
    const { userId, supabase, userMeta } = await resolveAuthenticatedUser(req);
    const state = getOrCreateUserState(userId);
    await hydrateStateFromSupabaseIfNeeded(state, supabase, userMeta);

    const todayStr = getDateStringInTimezone(new Date(), state.timezone);

    let newlyQualifiedToday = false;
    if (req.body?.dailyGoalMinutes !== undefined) {
      const requestedGoal = Math.max(
        5,
        Math.min(720, Math.round(Number(req.body.dailyGoalMinutes) || 60))
      );
      state.dailyGoalMinutes = requestedGoal;

      // Update today's qualifying target ONLY if today has not yet been completed,
      // or if the new target qualifies today immediately. Historical days are NEVER altered!
      const todayLog = state.dailyLogs[todayStr];
      if (todayLog) {
        if (!todayLog.qualified) {
          todayLog.qualifyingTargetMinutes = requestedGoal;
          if (todayLog.completedMinutes >= requestedGoal) {
            todayLog.qualified = true;
            todayLog.qualifiedAt = new Date().toISOString();
            newlyQualifiedToday = true;
          }
        }
      }
    }

    if (typeof req.body?.soundEnabled === "boolean") {
      state.soundEnabled = req.body.soundEnabled;
    }
    if (typeof req.body?.animationsEnabled === "boolean") {
      state.animationsEnabled = req.body.animationsEnabled;
    }
    if (req.body?.timezone) {
      state.timezone = sanitizeTimezone(String(req.body.timezone));
    }

    const payload = buildClientPayload(state, newlyQualifiedToday);

    await persistStreakStateToSupabase(supabase, userId, state, payload, {
      dateStr: todayStr,
    });

    return res.json({ success: true, streak: payload });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: err?.message || "Failed to update streak settings",
    });
  }
});

// POST /api/streaks/acknowledge-celebration — Persist that today's celebration popup was shown
streakRouter.post("/acknowledge-celebration", async (req, res) => {
  try {
    const { userId, supabase, userMeta } = await resolveAuthenticatedUser(req);
    const state = getOrCreateUserState(userId);
    await hydrateStateFromSupabaseIfNeeded(state, supabase, userMeta);

    const dateStr =
      String(req.body?.date || "").trim() ||
      getDateStringInTimezone(new Date(), state.timezone);

    if (state.dailyLogs[dateStr]) {
      state.dailyLogs[dateStr].celebratedAt = new Date().toISOString();
    }

    const payload = buildClientPayload(state, false);

    if (state.dailyLogs[dateStr]) {
      await persistStreakStateToSupabase(supabase, userId, state, payload, {
        dateStr,
      });
    }

    return res.json({ success: true, streak: payload });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: err?.message || "Failed to acknowledge streak celebration",
    });
  }
});
