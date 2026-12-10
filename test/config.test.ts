import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { test } from "node:test";
import { join } from "node:path";
import { readConfig, syncPreferences, writeConfig } from "../src/core/config";
import { tempDir } from "./helpers";

test("native preference changes reach the collector without overwriting channel configuration", (t) => {
  const path = join(tempDir(t), "config.json");
  writeConfig(
    {
      notifications: true,
      contentSearchEnabled: true,
      notificationChannels: ["custom"],
      autoArchiveDoneHours: 12,
    },
    path,
  );
  const deeplink = "raycast://extensions/silencerichard/agent-inbox";
  syncPreferences({ notifications: false, contentSearchEnabled: false, resumeTerminal: "ghostty" }, deeplink, path);
  assert.deepEqual(readConfig(path), {
    notifications: false,
    confirmNotificationJump: false,
    contentSearchEnabled: false,
    resumeTerminal: "ghostty",
    deeplinkBase: deeplink,
    autoSubscribe: "off",
    autoUnsubscribeDays: 3,
    autoArchiveDoneHours: 12,
    notificationChannels: ["custom"],
  });
  syncPreferences(
    {
      notifications: true,
      confirmNotificationJump: true,
      contentSearchEnabled: true,
      resumeTerminal: "invalid",
      autoSubscribe: "first_message",
      autoUnsubscribeDays: "7",
    },
    deeplink,
    path,
  );
  assert.equal(readConfig(path).notifications, true);
  assert.equal(readConfig(path).confirmNotificationJump, true);
  assert.equal(readConfig(path).contentSearchEnabled, true);
  assert.equal(readConfig(path).resumeTerminal, "terminal");
  assert.equal(readConfig(path).autoSubscribe, "first_message");
  assert.equal(readConfig(path).autoUnsubscribeDays, 7);
  assert.equal(readConfig(path).autoArchiveDoneHours, 12);
  assert.deepEqual(readConfig(path).notificationChannels, ["custom"]);
});

test("readConfig and syncPreferences normalize autoSubscribe, autoUnsubscribeDays, and autoArchiveDoneHours", (t) => {
  const path = join(tempDir(t), "config.json");
  const deeplink = "raycast://extensions/silencerichard/agent-inbox";

  writeFileSync(path, JSON.stringify({ autoSubscribe: true, autoUnsubscribeDays: "0", autoArchiveDoneHours: "0" }));
  assert.equal(readConfig(path).autoSubscribe, "first_message");
  assert.equal(readConfig(path).autoUnsubscribeDays, 0);
  assert.equal(readConfig(path).autoArchiveDoneHours, 0);

  writeFileSync(
    path,
    JSON.stringify({
      autoSubscribe: false,
      autoUnsubscribeDays: "not-a-number",
      autoArchiveDoneHours: "invalid",
      confirmNotificationJump: 1,
    }),
  );
  assert.equal(readConfig(path).autoSubscribe, "off");
  assert.equal(readConfig(path).autoUnsubscribeDays, 3);
  assert.equal(readConfig(path).autoArchiveDoneHours, 24);
  assert.equal(readConfig(path).confirmNotificationJump, true);

  syncPreferences(
    {
      notifications: true,
      contentSearchEnabled: false,
      resumeTerminal: "iterm",
      autoSubscribe: true,
      autoUnsubscribeDays: "0",
    },
    deeplink,
    path,
  );
  assert.equal(readConfig(path).autoSubscribe, "first_message");
  assert.equal(readConfig(path).autoUnsubscribeDays, 0);

  syncPreferences(
    {
      notifications: true,
      contentSearchEnabled: false,
      resumeTerminal: "iterm",
      autoSubscribe: "session_start",
      autoUnsubscribeDays: "14",
    },
    deeplink,
    path,
  );
  assert.equal(readConfig(path).autoSubscribe, "session_start");
  assert.equal(readConfig(path).autoUnsubscribeDays, 14);

  syncPreferences(
    {
      notifications: true,
      contentSearchEnabled: false,
      resumeTerminal: "iterm",
      autoSubscribe: "unexpected",
      autoUnsubscribeDays: -5,
    },
    deeplink,
    path,
  );
  assert.equal(readConfig(path).autoSubscribe, "off");
  assert.equal(readConfig(path).autoUnsubscribeDays, 0);
});
