import { Alert, closeMainWindow, confirmAlert, Icon, showHUD, showToast, Toast } from "@raycast/api";
import { allAdapters, getAdapter } from "../core/adapters";
import { Store } from "../core/db";
import { enrichClaudeSessions } from "../core/claude-desktop";
import { agentHostLabel } from "../core/format";
import { TitleSynchronizer } from "../core/titles";
import { Config, Session } from "../core/types";
import { recoverIdleSessionStates } from "../core/transcript-state";
import { readCodexTitles } from "./codex-desktop";

export const store = new Store();
const titleSync = new TitleSynchronizer(store, () =>
  allAdapters().map((adapter) =>
    adapter.id === "codex" ? { ...adapter, source: { ...adapter.source, titles: readCodexTitles } } : adapter,
  ),
);
export const refreshSessionTitles = (sessions: Session[]) => titleSync.refresh(sessions);

export async function activeSessions(): Promise<Session[]> {
  return recoverIdleSessionStates(await refreshSessionTitles(enrichClaudeSessions(await store.active())));
}

export async function allSessions(limit = 500): Promise<Session[]> {
  return recoverIdleSessionStates(enrichClaudeSessions(await store.all(limit)));
}

/** Jump back to the session and close Raycast. Shows a HUD when a fallback was used. */
export async function jumpBack(session: Session, config: Config): Promise<void> {
  const adapter = getAdapter(session.agent);
  if (!adapter) {
    await showToast({ style: Toast.Style.Failure, title: "Couldn't jump back", message: session.agent });
    return;
  }
  const toast = await showToast({ style: Toast.Style.Animated, title: "Jump to Session" });
  try {
    const r = await adapter.jump(session, config);
    if (!r.ok) {
      toast.style = Toast.Style.Failure;
      toast.title = "Couldn't jump back";
      return;
    }
    toast.hide();
    if (r.method === "copied") await showHUD("Session ID copied — paste it in the app");
    else if (r.method === "resume") await showHUD("Resumed in a new terminal");
    else await closeMainWindow({ clearRootSearch: true });
  } catch (e) {
    toast.style = Toast.Style.Failure;
    toast.title = "Couldn't jump back";
    toast.message = String((e as Error).message ?? e);
  }
}

/** Handle notification deeplink launch (`raycast://…/inbox?context={"jump":{…}}`). */
export async function notificationJump(
  target: { agent: string; sessionId: string },
  config: Config,
  deps: {
    getSession?: (agent: string, sessionId: string) => Promise<Session | undefined>;
    enrich?: (session: Session) => Session;
    confirm?: typeof confirmAlert;
    toast?: typeof showToast;
    jump?: (session: Session, config: Config) => Promise<void>;
  } = {},
): Promise<void> {
  const getSession = deps.getSession ?? ((agent, sessionId) => store.get(agent, sessionId));
  const enrich = deps.enrich ?? ((s) => enrichClaudeSessions([s])[0]);
  const confirm = deps.confirm ?? confirmAlert;
  const toast = deps.toast ?? showToast;
  const jump = deps.jump ?? jumpBack;

  let s: Session;
  try {
    const found = await getSession(target.agent, target.sessionId);
    if (!found) {
      await toast({ style: Toast.Style.Failure, title: "Session not found" });
      return;
    }
    s = enrich(found);
  } catch (e) {
    await toast({
      style: Toast.Style.Failure,
      title: "Couldn't jump back",
      message: String((e as Error).message ?? e),
    });
    return;
  }
  if (config.confirmNotificationJump) {
    const ok = await confirm({
      icon: Icon.ArrowNe,
      title: "Jump back to " + agentHostLabel(s.agent, s.host) + "?",
      message: s.title || s.sessionId,
      primaryAction: { title: "Jump to Session", style: Alert.ActionStyle.Default },
      dismissAction: { title: "Cancel" },
    });
    if (!ok) return;
  }
  await jump(s, config);
}
