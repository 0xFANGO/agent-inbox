import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { CONFIG_PATH } from "./paths";
import { AutoSubscribeMode, Config, ResumeTerminal } from "./types";

export const DEFAULT_DEEPLINK_BASE = "raycast://extensions/silencerichard/agent-inbox";

export const DEFAULT_CONFIG: Config = {
  notifications: true,
  confirmNotificationJump: false,
  contentSearchEnabled: false,
  deeplinkBase: DEFAULT_DEEPLINK_BASE,
  resumeTerminal: "terminal",
  autoSubscribe: "off",
  autoUnsubscribeDays: 3,
  autoArchiveDoneHours: 24,
};

export function normalizeAutoSubscribe(value: unknown): AutoSubscribeMode {
  if (value === true) return "first_message";
  if (value === false) return "off";
  if (value === "off" || value === "first_message" || value === "session_start") return value;
  return "off";
}

function normalizeNonNegativeNumber(value: unknown, fallback: number): number {
  if (value === undefined || value === null || typeof value === "boolean") return fallback;
  if (typeof value === "string" && value.trim() === "") return fallback;
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value.trim()) : Number.NaN;
  if (!Number.isFinite(parsed)) return fallback;
  return parsed <= 0 ? 0 : parsed;
}

function normalizeTerminal(value: unknown): ResumeTerminal {
  return value === "iterm" || value === "ghostty" ? value : "terminal";
}

function normalizeConfig(raw: Record<string, unknown>): Config {
  return {
    ...DEFAULT_CONFIG,
    ...raw,
    notifications: typeof raw.notifications === "boolean" ? raw.notifications : DEFAULT_CONFIG.notifications,
    confirmNotificationJump: Boolean(raw.confirmNotificationJump),
    contentSearchEnabled:
      typeof raw.contentSearchEnabled === "boolean" ? raw.contentSearchEnabled : DEFAULT_CONFIG.contentSearchEnabled,
    deeplinkBase:
      typeof raw.deeplinkBase === "string" && raw.deeplinkBase ? raw.deeplinkBase : DEFAULT_CONFIG.deeplinkBase,
    resumeTerminal: normalizeTerminal(raw.resumeTerminal),
    autoSubscribe: normalizeAutoSubscribe(raw.autoSubscribe),
    autoUnsubscribeDays: normalizeNonNegativeNumber(raw.autoUnsubscribeDays, DEFAULT_CONFIG.autoUnsubscribeDays),
    autoArchiveDoneHours: normalizeNonNegativeNumber(
      raw.autoArchiveDoneHours,
      DEFAULT_CONFIG.autoArchiveDoneHours ?? 24,
    ),
  };
}

/** ~/.sessions/config.json is shared by the Raycast extension and the hook CLI. */
export function readConfig(path = CONFIG_PATH): Config {
  try {
    const raw = JSON.parse(readFileSync(path, "utf8"));
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ...DEFAULT_CONFIG };
    return normalizeConfig(raw as Record<string, unknown>);
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function writeConfig(patch: Partial<Config>, path = CONFIG_PATH): Config {
  const current = readConfig(path);
  const next = normalizeConfig({ ...current, ...patch });
  if (JSON.stringify(next) !== JSON.stringify(current) || !existsSync(path)) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(next, null, 2) + "\n");
  }
  return next;
}

export interface ExtensionPreferences {
  notifications: boolean;
  confirmNotificationJump?: boolean;
  contentSearchEnabled: boolean;
  resumeTerminal: string;
  autoSubscribe?: AutoSubscribeMode | boolean | string;
  autoUnsubscribeDays?: number | string;
  autoArchiveDoneHours?: number | string;
}

/** Raycast owns user preferences; other CLI/channel settings remain intact. */
export function syncPreferences(preferences: ExtensionPreferences, deeplinkBase: string, path = CONFIG_PATH): Config {
  return writeConfig(
    {
      notifications: preferences.notifications,
      confirmNotificationJump: Boolean(preferences.confirmNotificationJump),
      contentSearchEnabled: preferences.contentSearchEnabled,
      resumeTerminal: normalizeTerminal(preferences.resumeTerminal),
      autoSubscribe: normalizeAutoSubscribe(preferences.autoSubscribe),
      autoUnsubscribeDays: normalizeNonNegativeNumber(
        preferences.autoUnsubscribeDays,
        DEFAULT_CONFIG.autoUnsubscribeDays,
      ),
      ...(preferences.autoArchiveDoneHours !== undefined
        ? {
            autoArchiveDoneHours: normalizeNonNegativeNumber(
              preferences.autoArchiveDoneHours,
              DEFAULT_CONFIG.autoArchiveDoneHours ?? 24,
            ),
          }
        : {}),
      deeplinkBase,
    },
    path,
  );
}
