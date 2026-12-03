import { api, currentContext, layoutDetection, loadSettings } from "./api.js";
import { COMMANDS, HISTORY_COMMANDS, nextIndex, RECENT_TAB_COMMANDS, selectedAction, TAB_ACTION_COMMANDS, TAB_CREATION_COMMANDS } from "./layout.js";

const activeTabs = new Map();
const recentTabIds = [];
let recentCycle = null;
let windowCycle = null;
let windowCommands = Promise.resolve();
const moveFeedback = new Map();

const tabTrackingReady = api.windows.getAll({ populate: true }).then((windows) => {
  for (const window of windows) {
    const tab = window.tabs?.find(({ active }) => active);
    if (tab) activeTabs.set(window.id, tab);
  }
  recentTabIds.push(...windows
    .flatMap(({ tabs = [] }) => tabs)
    .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))
    .map(({ id }) => id));
}).catch(() => {});

api.tabs.onActivated.addListener(async ({ tabId, windowId }) => {
  try {
    activeTabs.set(windowId, await api.tabs.get(tabId));
  } catch {
    activeTabs.delete(windowId);
  }
  rememberTab(tabId);
});

// A same-window move only dispatches for the tab moved directly. Update the
// active tab's cached position even when a neighbor crosses it.
api.tabs.onMoved?.addListener((tabId, { windowId, fromIndex, toIndex }) => {
  const active = activeTabs.get(windowId);
  if (!active) return;
  if (active.id === tabId) active.index = toIndex;
  else if (fromIndex < active.index && active.index <= toIndex) active.index--;
  else if (toIndex <= active.index && active.index < fromIndex) active.index++;
});

// Cross-window moves dispatch detach/attach instead of onMoved. A moved
// active tab stops being tracked in its old window; normal activation picks
// up the successor and, when selected, the moved tab in its destination.
api.tabs.onDetached?.addListener((tabId, { oldWindowId, oldPosition }) => {
  const active = activeTabs.get(oldWindowId);
  if (active?.id === tabId) activeTabs.delete(oldWindowId);
  else if (active && oldPosition < active.index) active.index--;
});
api.tabs.onAttached?.addListener((tabId, { newWindowId, newPosition }) => {
  const active = activeTabs.get(newWindowId);
  if (active?.id === tabId) active.index = newPosition;
  else if (active && newPosition <= active.index) active.index++;
});

api.tabs.onRemoved.addListener(async (tabId, { isWindowClosing, windowId }) => {
  const recentIndex = recentTabIds.indexOf(tabId);
  if (recentIndex !== -1) recentTabIds.splice(recentIndex, 1);
  recentCycle = null;
  const closedTab = activeTabs.get(windowId);
  if (isWindowClosing || closedTab?.id === tabId) activeTabs.delete(windowId);
  if (isWindowClosing || closedTab?.id !== tabId || !Number.isInteger(closedTab.index)) return;
  const closedIndex = closedTab.index;

  const { closeDirection } = await loadSettings();
  if (closeDirection === "browser") return;

  const tabs = await api.tabs.query({ windowId }).catch(() => []);
  const target = tabs.find(({ index }) => index === closedIndex - (closeDirection === "backward" ? 1 : 0));
  if (target?.id != null) await api.tabs.update(target.id, { active: true }).catch(() => {});
});

const uiCommands = [...COMMANDS, ...RECENT_TAB_COMMANDS, ...HISTORY_COMMANDS, ...TAB_CREATION_COMMANDS, ...TAB_ACTION_COMMANDS];
const practiceSessions = new Map();
api.runtime?.onConnect?.addListener((port) => {
  const tabId = port.sender?.tab?.id;
  const page = port.sender?.url?.split("#")[0];
  if (port.name !== "shortcut-practice" || !Number.isInteger(tabId) || page !== api.runtime.getURL("options.html")) return;
  const session = { port, expires: Date.now() + 45000 };
  const cleanUp = () => {
    clearTimeout(session.timer);
    if (practiceSessions.get(tabId) === session) practiceSessions.delete(tabId);
  };
  if (practiceSessions.has(tabId)) practiceSessions.get(tabId).port.disconnect();
  practiceSessions.set(tabId, session);
  port.onDisconnect.addListener(cleanUp);
  session.timer = setTimeout(() => {
    cleanUp();
    try { port.postMessage({ type: "ended" }); } catch { /* The tab already closed. */ }
    port.disconnect();
  }, 45000);
  session.timer.unref?.();
  port.postMessage({ type: "ready" });
});

api.commands.onCommand.addListener(async (command, commandTab) => {
  if (practiceSessions.size && uiCommands.includes(command)) {
    const context = await currentContext(commandTab).catch(() => null);
    const activeTab = context?.activeTab;
    const session = practiceSessions.get(activeTab?.id);
    if (session && activeTab.active && context.window.focused !== false && Date.now() < session.expires) {
      // Once captured, never replay a practice command, even if the panel
      // closes while we resolve the action or the preview cannot be shown.
      let layout, action;
      if (COMMANDS.includes(command)) {
        try {
          const settings = await loadSettings();
          const detection = settings.layoutMode === "auto" ? await layoutDetection(context.window, activeTab, settings) : null;
          layout = detection?.confidence === "uncertain" ? null : detection?.layout ?? settings.layoutMode;
          if (layout && layout !== "auto") action = selectedAction(settings, layout, command);
        } catch { /* The command still arrived; mapping is unavailable. */ }
      }
      if (practiceSessions.get(activeTab.id) === session && Date.now() < session.expires) {
        try { session.port.postMessage({ type: "received", command, layout, action }); } catch { /* Panel closed. */ }
      }
      return;
    }
  }
  return executeCommand(command, commandTab);
});
api.runtime?.onMessage?.addListener((message, sender, sendResponse) => {
  if (message?.type !== "run-command" || !uiCommands.includes(message.command)) return;
  // Explicit response works in Firefox and Chrome 127, before Promise replies were supported.
  (async () => {
    const target = Number.isInteger(message.targetTabId) ? await api.tabs.get(message.targetTabId) : sender.tab;
    const result = await executeCommand(message.command, target, true);
    sendResponse(result?.needsConfirmation ? { ok: false, needsConfirmation: true } : { ok: true, ...(result?.feedback ? { feedback: result.feedback } : {}) });
  })().catch((error) => {
    console.warn("Could not run tab action:", error);
    sendResponse({ ok: false, error: error.message });
  });
  return true;
});

async function executeCommand(command, commandTab, fromUI = false) {
  const quiet = (error) => { if (fromUI) throw error; };
  if (RECENT_TAB_COMMANDS.includes(command)) {
    const { tabLoopScope } = await loadSettings();
    if (tabLoopScope === "window") {
      recentCycle = null;
      const next = windowCommands.then(() => switchWindowTab(command, commandTab));
      windowCommands = next.catch(() => {});
      await next;
    } else {
      windowCycle = null;
      await switchRecentTab(command);
    }
    return;
  }

  if (HISTORY_COMMANDS.includes(command)) {
    const { activeTab } = await currentContext(commandTab);
    if (activeTab) await api.tabs[command === "history-back" ? "goBack" : "goForward"](activeTab.id).catch(quiet);
    return;
  }

  if (TAB_CREATION_COMMANDS.includes(command)) {
    const { activeTab, window } = await currentContext(commandTab);
    if (!activeTab) return;
    await api.tabs.create(command === "new-tab-end"
      ? { windowId: window.id, openerTabId: activeTab.id }
      : { windowId: window.id, index: activeTab.index + (command === "new-tab-after" ? 1 : 0), openerTabId: activeTab.id });
    return;
  }

  if (TAB_ACTION_COMMANDS.includes(command)) {
    const { activeTab, tabs, window } = await currentContext(commandTab);
    if (!activeTab?.id) return;

    if (command === "switch-first" || command === "switch-last") {
      const target = command === "switch-first" ? tabs[0] : tabs.at(-1);
      if (target?.id && target.id !== activeTab.id) await api.tabs.update(target.id, { active: true }).catch(quiet);
    } else if (command === "move-first" || command === "move-last") {
      const index = command === "move-first" ? 0 : Math.max(0, tabs.length - 1);
      return moveWithinStrip(activeTab, tabs, index, fromUI);
    } else if (command === "duplicate-tab") {
      if (api.tabs.duplicate) await api.tabs.duplicate(activeTab.id).catch(quiet);
    } else if (command === "toggle-pin") {
      await api.tabs.update(activeTab.id, { pinned: !activeTab.pinned }).catch(quiet);
    } else if (command === "toggle-mute") {
      await api.tabs.update(activeTab.id, { muted: !activeTab.mutedInfo?.muted }).catch(quiet);
    } else if (command === "move-to-new-window") {
      if (api.windows.create) await api.windows.create({ tabId: activeTab.id }).catch(quiet);
    } else if (command === "switch-next-window" || command === "switch-previous-window") {
      const target = await adjacentWindow(window.id, command === "switch-next-window" ? 1 : -1);
      const targetTab = target?.tabs?.find(({ active }) => active) ?? target?.tabs?.[0];
      if (target?.id != null) await api.windows.update(target.id, { focused: true }).catch(quiet);
      if (targetTab?.id != null) await api.tabs.update(targetTab.id, { active: true }).catch(quiet);
    } else if (command === "move-to-next-window") {
      const target = await adjacentWindow(window.id, 1);
      if (target?.id != null) {
        await api.tabs.move(activeTab.id, { windowId: target.id, index: -1 }).catch(quiet);
        await api.windows.update(target.id, { focused: true }).catch(quiet);
      }
    }
    return;
  }

  const [{ window, tabs, activeTab }, settings] = await Promise.all([currentContext(commandTab), loadSettings()]);
  if (!activeTab?.id) return;
  const layoutMode = settings.layoutMode;
  const detection = layoutMode === "auto" ? await layoutDetection(window, activeTab, settings) : null;

  if (detection?.confidence === "uncertain") {
    if (fromUI) return { needsConfirmation: true };
    if (!window.focused) {
      await api.action.setBadgeText({ tabId: activeTab.id, text: "?" });
      return;
    }

    try {
      await api.action.openPopup({ windowId: window.id });
    } catch (error) {
      console.warn("Could not open layout confirmation:", error);
      await api.action.setBadgeText({ tabId: activeTab.id, text: "?" });
    }
    return;
  }

  const layout = detection?.layout ?? layoutMode;
  if (!layout) return;
  const action = selectedAction(settings, layout, command);
  const offset = action.endsWith("Backward") ? -1 : 1;

  if (action === "historyBack" || action === "historyForward") {
    await api.tabs[action === "historyBack" ? "goBack" : "goForward"](activeTab.id).catch(quiet);
  } else if (action.startsWith("move")) {
    const index = nextIndex(activeTab.index, offset, tabs.length, false);
    return moveWithinStrip(activeTab, tabs, index, fromUI);
  } else if (tabs.length < 2) {
    return;
  } else if (action.startsWith("switch")) {
    const index = nextIndex(activeTab.index, offset, tabs.length, settings.wrapSwitching);
    const target = tabs[index];
    if (target?.id && target.id !== activeTab.id) await api.tabs.update(target.id, { active: true });
  }
}

const moveMessage = { edge: "moveEdge", pinned: "movePinnedBoundary", group: "moveGroupBoundary", failed: "moveNotCompleted" };

async function reportMove(tabId, feedback, fromUI) {
  if (fromUI) return { feedback };
  if (!api.action.setTitle || !api.i18n?.getMessage) return;
  const previous = moveFeedback.get(tabId);
  if (previous?.feedback === feedback) return;
  clearTimeout(previous?.timer);
  const marker = { feedback };
  moveFeedback.set(tabId, marker);
  await Promise.allSettled([
    api.action.setTitle({ tabId, title: api.i18n.getMessage(moveMessage[feedback]) }),
    api.action.setBadgeText({ tabId, text: "–" })
  ]);
  if (moveFeedback.get(tabId) !== marker) return;
  marker.timer = setTimeout(async () => {
    if (moveFeedback.get(tabId) !== marker) return;
    moveFeedback.delete(tabId);
    // Don't erase a later layout-confirmation badge.
    if (await api.action.getBadgeText?.({ tabId }).catch(() => null) === "–") {
      await api.action.setBadgeText({ tabId, text: "" }).catch(() => {});
    }
    await api.action.setTitle({ tabId, title: api.i18n.getMessage("actionTitle") }).catch(() => {});
  }, 1800);
  marker.timer?.unref?.();
}

async function moveWithinStrip(tab, tabs, index, fromUI) {
  if (index === tab.index) return reportMove(tab.id, "edge", fromUI);
  const target = tabs.find((candidate) => candidate.index === index);
  if (target && typeof tab.pinned === "boolean" && typeof target.pinned === "boolean" && tab.pinned !== target.pinned) {
    return reportMove(tab.id, "pinned", fromUI);
  }

  // Group IDs describe membership, not whether a group is collapsed. Only
  // block known membership changes or insertion into the middle of a group.
  if (target && Number.isInteger(tab.groupId) && Number.isInteger(target.groupId) && target.groupId !== tab.groupId) {
    const beyond = tabs.find((candidate) => candidate.index === index + Math.sign(index - tab.index));
    if (tab.groupId >= 0 || (target.groupId >= 0 && beyond?.groupId === target.groupId)) {
      return reportMove(tab.id, "group", fromUI);
    }
  }

  try {
    const result = await api.tabs.move(tab.id, { index });
    const moved = Array.isArray(result) ? result[0] : result;
    if (!moved || !Number.isInteger(moved.index) || moved.index === tab.index) {
      return reportMove(tab.id, "failed", fromUI);
    }
    // Same-window tabs.move preserves the active tab; don't steal focus
    // by reactivating if the user selected something else during the call.
  } catch {
    return reportMove(tab.id, "failed", fromUI);
  }
}

async function adjacentWindow(currentWindowId, direction) {
  const windows = await api.windows.getAll({ populate: true }).catch(() => []);
  const candidates = windows.filter(({ type }) => !type || type === "normal");
  if (candidates.length < 2) return null;
  const currentIndex = candidates.findIndex(({ id }) => id === currentWindowId);
  if (currentIndex === -1) return candidates[direction === 1 ? 0 : candidates.length - 1];
  return candidates[(currentIndex + direction + candidates.length) % candidates.length];
}

function rememberTab(tabId) {
  if (tabId == null) return;
  const index = recentTabIds.indexOf(tabId);
  if (index !== -1) recentTabIds.splice(index, 1);
  recentTabIds.unshift(tabId);
}

async function switchRecentTab(command) {
  await tabTrackingReady;
  if (recentTabIds.length < 2) return;

  const now = Date.now();
  const quick = command === "recent-tab-quick-switch";
  const family = quick ? "quick" : "normal";
  const timeout = quick ? 250 : 1000;
  if (!recentCycle || recentCycle.family !== family || now - recentCycle.lastUsed > timeout) {
    recentCycle = { family, ids: [...recentTabIds], index: 0, lastUsed: now };
  }

  const direction = command === "recent-tab-switch-reverse" ? -1 : 1;
  recentCycle.index = (recentCycle.index + direction + recentCycle.ids.length) % recentCycle.ids.length;
  recentCycle.lastUsed = now;
  const target = await api.tabs.get(recentCycle.ids[recentCycle.index]).catch(() => null);
  if (!target?.id) return;
  await api.tabs.update(target.id, { active: true });
  if (target.windowId != null) await api.windows.update(target.windowId, { focused: true });
}

// Keep a frozen MRU cycle like the global mode, but validate membership on
// every press: tabs can close or move and the originating window can change.
async function switchWindowTab(command, commandTab) {
  await tabTrackingReady;
  const { window, tabs, activeTab } = await currentContext(commandTab).catch(() => ({}));
  if (window?.id == null || !activeTab?.id) return;
  const localTabs = tabs.filter((tab) => tab.id != null && tab.windowId === window.id);
  if (!localTabs.some((tab) => tab.id === activeTab.id) || localTabs.length < 2) {
    windowCycle = null;
    return;
  }
  const now = Date.now();
  const quick = command === "recent-tab-quick-switch";
  const family = quick ? "quick" : "normal";
  if (!windowCycle || windowCycle.windowId !== window.id || windowCycle.family !== family
      || now - windowCycle.lastUsed > (quick ? 250 : 1000)
      || windowCycle.ids[windowCycle.index] !== activeTab.id) {
    const eligible = new Set(localTabs.map(({ id }) => id));
    const fallback = [...localTabs].sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));
    const ids = [...new Set([activeTab.id, ...recentTabIds.filter((id) => eligible.has(id)),
      ...fallback.map(({ id }) => id)])];
    windowCycle = { windowId: window.id, family, ids, index: 0, lastUsed: now };
  }

  const cycle = windowCycle;
  cycle.lastUsed = now;
  const direction = command === "recent-tab-switch-reverse" ? -1 : 1;
  for (let offset = 1; offset < cycle.ids.length; offset++) {
    const index = (cycle.index + direction * offset + cycle.ids.length) % cycle.ids.length;
    const id = cycle.ids[index];
    const target = await api.tabs.get(id).catch(() => null);
    if (!target || target.windowId !== window.id) continue;
    try {
      await api.tabs.update(id, { active: true });
    } catch {
      continue; // Closed between the lookup and activation.
    }
    cycle.index = index;
    return;
  }
}
