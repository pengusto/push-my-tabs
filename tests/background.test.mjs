import assert from "node:assert/strict";

let listener;
let runtimeListener;
let connectListener;
let settings = { layoutMode: "horizontal", presetId: "adaptive", wrapSwitching: true };
let tabs = [];
let updates = [];
let moves = [];
let history = [];
let creations = [];
let duplicates = [];
let windowCreates = [];
let windowUpdates = [];
let popupOpens = 0;
let popupOptions;
let popupFailure = false;
let badgeTexts = [];
let windowFocused = true;
let lastFocusedWindowId = 42;
let activatedListener;
let removedListener;
let movedListener;
let attachedListener;
let detachedListener;

globalThis.chrome = {
  action: {
    openPopup: async (options) => {
      popupOpens += 1;
      popupOptions = options;
      if (popupFailure) throw new Error("popup unavailable");
    },
    setBadgeText: async (details) => badgeTexts.push(details)
  },
  commands: { onCommand: { addListener: (value) => { listener = value; } } },
  runtime: { getURL: (path) => "chrome-extension://test/" + path, onConnect: { addListener: (value) => { connectListener = value; } }, onMessage: { addListener: (value) => { runtimeListener = value; } } },
  storage: { local: { get: async (defaults) => ({ ...defaults, ...settings }) } },
  windows: {
    getAll: async () => [{ id: 41, tabs: [{ id: 9, active: true }] }, { id: 42, tabs }, { id: 43, tabs: [{ id: 13, active: true }] }],
    get: async (id) => ({ id, focused: id === lastFocusedWindowId, width: 1400, height: 900, tabs: id === 42 ? tabs : [] }),
    getLastFocused: async () => ({ id: lastFocusedWindowId, focused: windowFocused, width: 1400, height: 900, tabs: lastFocusedWindowId === 42 ? tabs : [] }),
    update: async (id, properties) => windowUpdates.push([id, properties]),
    create: async (properties) => windowCreates.push(properties)
  },
  tabs: {
    get: async (id) => {
      const tab = tabs.find((tab) => tab.id === id);
      if (!tab) throw new Error(`No tab with id: ${id}`);
      return tab;
    },
    onActivated: { addListener: (value) => { activatedListener = value; } },
    onRemoved: { addListener: (value) => { removedListener = value; } },
    onMoved: { addListener: (value) => { movedListener = value; } },
    onAttached: { addListener: (value) => { attachedListener = value; } },
    onDetached: { addListener: (value) => { detachedListener = value; } },
    query: async ({ windowId }) => tabs.filter((tab) => windowId === 42),
    goBack: async (id) => history.push([id, "back"]),
    goForward: async (id) => history.push([id, "forward"]),
    create: async (properties) => creations.push(properties),
    duplicate: async (id) => duplicates.push(id),
    update: async (id, properties) => updates.push([id, properties]),
    move: async (id, properties) => moves.push([id, properties])
  }
};

await import("../src/background.js");

function setActive(index, length = 3) {
  tabs = Array.from({ length }, (_, tabIndex) => ({
    id: tabIndex + 10,
    windowId: 42,
    index: tabIndex,
    active: tabIndex === index,
    width: 1390,
    height: 780,
    url: "https://example.com/page"
  }));
  updates = [];
  moves = [];
  history = [];
  creations = [];
  duplicates = [];
  windowCreates = [];
  windowUpdates = [];
}

setActive(0);
tabs[1].windowId = 7;
await activatedListener({ tabId: 10, windowId: 42 });
await activatedListener({ tabId: 11, windowId: 7 });
await activatedListener({ tabId: 12, windowId: 42 });
await listener("recent-tab-quick-switch");
await listener("recent-tab-quick-switch");
assert.deepEqual(updates, [[11, { active: true }], [10, { active: true }]], "quick switching cycles through MRU tabs");
assert.deepEqual(windowUpdates[0], [7, { focused: true }], "MRU switching focuses tabs in other windows");
setActive(1);
lastFocusedWindowId = 99;
await listener("arrow-left", { id: 11, windowId: 42 });
assert.deepEqual(updates, [[10, { active: true }]], "commands use the tab window supplied by Chrome");
lastFocusedWindowId = 42;
await listener("recent-tab-switch");
await listener("recent-tab-switch-reverse");
assert.deepEqual(updates.slice(-2), [[11, { active: true }], [12, { active: true }]], "normal MRU switching can reverse direction");

setActive(1);
await listener("history-back");
await listener("history-forward");
assert.deepEqual(history, [[11, "back"], [11, "forward"]]);

setActive(1);
await listener("new-tab-before");
await listener("new-tab-after");
await listener("new-tab-end");
assert.deepEqual(creations, [
  { windowId: 42, index: 1, openerTabId: 11 },
  { windowId: 42, index: 2, openerTabId: 11 },
  { windowId: 42, openerTabId: 11 }
]);

setActive(1);
await listener("switch-first");
await listener("switch-last");
assert.deepEqual(updates, [[10, { active: true }], [12, { active: true }]], "first and last tab commands activate the boundaries");

setActive(1);
await listener("move-first");
await listener("move-last");
assert.deepEqual(moves, [[11, { index: 0 }], [11, { index: 2 }]], "first and last tab commands move the active tab");

setActive(1);
tabs[1].pinned = false;
tabs[1].mutedInfo = { muted: false };
await listener("duplicate-tab");
await listener("toggle-pin");
await listener("toggle-mute");
await listener("move-to-new-window");
assert.deepEqual(duplicates, [11], "duplicate command uses the active tab");
assert.deepEqual(updates, [[11, { pinned: true }], [11, { muted: true }]], "pin and mute commands toggle the active tab");
assert.deepEqual(windowCreates, [{ tabId: 11 }], "move-to-new-window moves the active tab into a new window");

setActive(1);
await listener("switch-next-window");
await listener("switch-previous-window");
await listener("move-to-next-window");
assert.deepEqual(windowUpdates.slice(0, 3), [[43, { focused: true }], [41, { focused: true }], [43, { focused: true }]], "window commands focus the adjacent windows");
assert.deepEqual(updates.slice(0, 2), [[13, { active: true }], [9, { active: true }]], "window switching activates the target tab");
assert.deepEqual(moves.slice(-1), [[11, { windowId: 43, index: -1 }]], "window move sends the active tab to the next window");

setActive(1);
function uiMessage(message, sender = {}) {
  return new Promise((resolve) => assert.equal(runtimeListener(message, sender, resolve), true));
}
assert.deepEqual(await uiMessage({ type: "run-command", command: "switch-first" }, { tab: tabs[1] }), { ok: true });
assert.deepEqual(updates, [[10, { active: true }]], "popup commands use the sender tab context");

setActive(1);
settings.closeDirection = "browser";
tabs[1].openerTabId = 10;
await activatedListener({ tabId: 11, windowId: 42 });
tabs.splice(1, 1);
tabs[1].index = 1;
await removedListener(11, { isWindowClosing: false, windowId: 42 });
assert.deepEqual(updates, [], "Chrome keeps control of native close selection by default");

setActive(1);
settings.closeDirection = "forward";
await activatedListener({ tabId: 11, windowId: 42 });
tabs.splice(1, 1);
tabs[1].index = 1;
await removedListener(11, { isWindowClosing: false, windowId: 42 });
assert.deepEqual(updates, [[12, { active: true }]], "closing the active tab can select right/down");

settings.closeDirection = "backward";
setActive(1);
await activatedListener({ tabId: 11, windowId: 42 });
tabs.splice(1, 1);
tabs[1].index = 1;
await removedListener(11, { isWindowClosing: false, windowId: 42 });
assert.deepEqual(updates, [[10, { active: true }]], "closing the active tab can select left/up");

setActive(1);
await activatedListener({ tabId: 11, windowId: 42 });
tabs.splice(2, 1);
await removedListener(12, { isWindowClosing: false, windowId: 42 });
assert.deepEqual(updates, [], "closing a background tab keeps the active tab");

setActive(1);
await activatedListener({ tabId: 999, windowId: 42 });
tabs.splice(1, 1);
await removedListener(11, { isWindowClosing: false, windowId: 42 });
assert.deepEqual(updates, [], "missing activated tabs do not reuse stale active state");

setActive(1);
await listener("arrow-left");
assert.deepEqual(updates, [[10, { active: true }]]);

settings = {
  layoutMode: "horizontal",
  presetId: "custom",
  customPreset: { horizontal: { "arrow-left": "historyBack", "arrow-right": "historyForward" } }
};
setActive(0, 1);
await listener("arrow-left");
await listener("arrow-right");
assert.deepEqual(history, [[10, "back"], [10, "forward"]], "browser history works with a single tab");

settings = { layoutMode: "horizontal", presetId: "adaptive", wrapSwitching: true };

setActive(2);
await listener("arrow-right");
assert.deepEqual(updates, [[10, { active: true }]]);

settings.wrapSwitching = false;
setActive(0);
await listener("arrow-left");
assert.deepEqual(updates, []);

setActive(1);
await listener("arrow-up");
assert.deepEqual(moves, [[11, { index: 0 }]]);

setActive(2);
await listener("arrow-down");
assert.deepEqual(moves, []);

setActive(0, 1);
await listener("arrow-right");
await listener("arrow-down");
assert.deepEqual(updates, []);
assert.deepEqual(moves, []);

settings = { layoutMode: "auto", presetId: "adaptive", wrapSwitching: true };
setActive(0, 1);
tabs[0] = { ...tabs[0], width: undefined, height: undefined };
await listener("arrow-right");
assert.equal(popupOpens, 1);

setActive(1);
tabs = tabs.map((tab) => ({ ...tab, width: 1200, height: 700 }));
await listener("arrow-left");
assert.equal(popupOpens, 2);
assert.deepEqual(popupOptions, { windowId: 42 });
assert.deepEqual(updates, []);
assert.deepEqual(moves, []);

windowFocused = false;
await listener("arrow-left");
assert.equal(popupOpens, 2);
assert.deepEqual(badgeTexts, [{ tabId: 11, text: "?" }]);

windowFocused = true;
popupFailure = true;
const warn = console.warn;
console.warn = () => {};
await listener("arrow-left");
console.warn = warn;
assert.deepEqual(badgeTexts.at(-1), { tabId: 11, text: "?" });
popupFailure = false;

settings = {
  layoutMode: "auto",
  siteProfiles: { "https://example.com": { "200:200": "vertical" } },
  presetId: "adaptive",
  wrapSwitching: true
};
setActive(1);
tabs = tabs.map((tab) => ({ ...tab, width: 1200, height: 700 }));
await listener("arrow-up");
assert.deepEqual(updates, [[10, { active: true }]], "site profile resolves ambiguous geometry");

settings = {
  layoutMode: "auto", presetId: "adaptive", wrapSwitching: true,
  layoutHints: { "200:200": "vertical", "200:240": "horizontal" }
};
setActive(1);
tabs = tabs.map(tab => ({ ...tab, url: "https://other.example/", width: 1200, height: 700 }));
const opensBeforeShared = popupOpens;
await listener("arrow-up");
assert.deepEqual(updates, [[10, { active: true }]], "global confirmation works on another site's keyboard command");
assert.equal(popupOpens, opensBeforeShared);
setActive(1);
tabs = tabs.map(tab => ({ ...tab, width: 1180, height: 700 }));
await listener("arrow-up");
assert.deepEqual(updates, [[10, { active: true }]], "small width variation keeps the confirmed mapping");
setActive(1);
tabs = tabs.map(tab => ({ ...tab, width: 1200, height: 680 }));
await listener("arrow-up");
assert.deepEqual(updates, [], "conflicting measurements must not switch or move a tab");
assert.deepEqual(moves, []);
assert.equal(popupOpens, opensBeforeShared + 1);
setActive(1);
tabs = tabs.map(tab => ({ ...tab, width: 1200, height: 660 }));
await listener("arrow-left");
assert.deepEqual(updates, [[10, { active: true }]], "a known horizontal layout immediately uses left/right for switching");

settings = { layoutMode: "horizontal", presetId: "adaptive", wrapSwitching: true };
setActive(1);
lastFocusedWindowId = 99;
assert.deepEqual(await uiMessage({ type: "run-command", command: "arrow-left", targetTabId: 11 }), { ok: true });
assert.deepEqual(updates, [[10, { active: true }]], "UI keeps the target tab even if another window becomes focused");
lastFocusedWindowId = 42;
assert.deepEqual(await uiMessage({ type: "run-command", command: "new-tab-after", targetTabId: 11 }), { ok: true });
assert.deepEqual(creations, [{ windowId: 42, index: 2, openerTabId: 11 }]);
assert.equal(runtimeListener({ type: "run-command", command: "arbitrary-code" }, {}, () => assert.fail("Unknown UI command replied")), undefined);
const savedWarn = console.warn;
console.warn = () => {};
try {
  const result = await uiMessage({ type: "run-command", command: "arrow-left", targetTabId: 999 });
  assert.equal(result.ok, false, "Missing targets must fail rather than silently using a different tab");
} finally { console.warn = savedWarn; }
settings = { layoutMode: "auto", presetId: "adaptive" };
setActive(1);
tabs = tabs.map(tab => ({ ...tab, width: 1200, height: 700 }));
assert.deepEqual(await uiMessage({ type: "run-command", command: "arrow-left", targetTabId: 11 }), { ok: false, needsConfirmation: true });
assert.deepEqual(updates, [], "UI must confirm newly ambiguous geometry before any action");
settings.layoutMode = "horizontal";
const originalDuplicate = chrome.tabs.duplicate;
chrome.tabs.duplicate = async () => { throw new Error("Tab disappeared"); };
console.warn = () => {};
try {
  assert.equal((await uiMessage({ type: "run-command", command: "duplicate-tab", targetTabId: 11 })).ok, false, "UI must not acknowledge swallowed operation failures");
  await listener("duplicate-tab"); // Keyboard races remain quiet.
} finally { console.warn = savedWarn; chrome.tabs.duplicate = originalDuplicate; }
console.log("background command and acknowledged UI-action checks passed");

// Current-window TabLoop anchors to the command tab even with stale focus.
settings = { ...settings, tabLoopScope: "window" };
setActive(0, 5);
tabs[1].windowId = 7;
lastFocusedWindowId = 99;
await activatedListener({ tabId: 14, windowId: 42 });
await activatedListener({ tabId: 13, windowId: 42 });
await activatedListener({ tabId: 11, windowId: 7 });
await activatedListener({ tabId: 12, windowId: 42 });
await activatedListener({ tabId: 10, windowId: 42 });
await listener("recent-tab-switch", { id: 10, windowId: 42 });
assert.deepEqual(updates, [[12, { active: true }]]);
assert.deepEqual(windowUpdates, []);

// A frozen-cycle candidate closes; next forward skips it. Reverse remains local.
tabs = tabs.filter(({ id }) => id !== 13);
await removedListener(13, { isWindowClosing: false, windowId: 42 });
await listener("recent-tab-switch", { id: 12, windowId: 42 });
await listener("recent-tab-switch-reverse", { id: 14, windowId: 42 });
assert.deepEqual(updates.map(([id]) => id), [12, 14, 12]);
assert.deepEqual(windowUpdates, []);

// A new/untracked tab remains eligible while cold tracking history is sparse.
setActive(0, 1);
tabs.push({ id: 77, index: 1, windowId: 42, active: false, lastAccessed: Date.now() });
await listener("recent-tab-quick-switch", { id: 10, windowId: 42 });
assert.deepEqual(updates, [[77, { active: true }]]);
// Moving the other tab out of the window leaves a no-op, even with other MRU tabs.
tabs[1].windowId = 7;
await listener("recent-tab-quick-switch", { id: 10, windowId: 42 });
assert.deepEqual(updates, [[77, { active: true }]]);
assert.deepEqual(windowUpdates, []);

// Movement distinguishes real constraints from a browser refusing the request.
settings = { layoutMode: "horizontal", presetId: "adaptive" };
lastFocusedWindowId = 42;
function runMove(command, tabId) {
  return new Promise((resolve) => runtimeListener({ type: "run-command", command, targetTabId: tabId }, {}, resolve));
}

setActive(0);
assert.deepEqual(await runMove("move-first", 10), { ok: true, feedback: "edge" });
assert.deepEqual(await runMove("arrow-up", 10), { ok: true, feedback: "edge" });
setActive(2);
assert.deepEqual(await runMove("move-last", 12), { ok: true, feedback: "edge" });
assert.deepEqual(await runMove("arrow-down", 12), { ok: true, feedback: "edge" });
assert.deepEqual(moves, []);

setActive(1);
tabs.forEach((tab, index) => { tab.pinned = index === 0; tab.groupId = -1; });
assert.deepEqual(await runMove("arrow-up", 11), { ok: true, feedback: "pinned" });
assert.deepEqual(moves, []);
tabs[1].pinned = true;
tabs[2].pinned = false;
assert.deepEqual(await runMove("arrow-down", 11), { ok: true, feedback: "pinned" });
assert.deepEqual(updates, [], "blocked moves never implicitly pin, unpin, or activate");

setActive(0);
tabs.forEach((tab, index) => { tab.pinned = false; tab.groupId = index ? 35 : -1; });
assert.deepEqual(await runMove("arrow-down", 10), { ok: true, feedback: "group" });
assert.deepEqual(moves, []);
tabs[0].groupId = 35;
let result = "success";
chrome.tabs.move = async (id, properties) => {
  moves.push([id, properties]);
  if (result === "error") throw Error("editing tabs is temporarily disabled");
  if (result === "empty") return [];
  const tab = tabs.find((entry) => entry.id === id);
  return { ...tab, index: properties.index };
};
assert.deepEqual(await runMove("arrow-down", 10), { ok: true });
assert.deepEqual(moves.at(-1), [10, { index: 1 }], "moves within one group remain enabled");
assert.deepEqual(updates, [], "successful same-window moves leave native activation intact");

setActive(1);
result = "error";
assert.deepEqual(await runMove("arrow-up", 11), { ok: true, feedback: "failed" });
result = "empty";
assert.deepEqual(await runMove("arrow-down", 11), { ok: true, feedback: "failed" });
assert.equal(moves.length, 2, "unknown group metadata does not pretend a group boundary exists");
let titles = [];
chrome.i18n = { getMessage: (key) => key };
chrome.action.setTitle = async ({ title }) => titles.push(title);
await listener("move-first", { id: 11, windowId: 42 });
await listener("move-first", { id: 11, windowId: 42 });
assert.deepEqual(titles, ["moveNotCompleted"], "keyboard boundary feedback does not repeat while displayed");

setActive(1);
settings = { layoutMode: "horizontal", presetId: "adaptive" };
const makePort = (id, path) => {
  const events = [];
  let onDisconnect;
  return { events, name: "shortcut-practice", sender: { tab: { id }, url: chrome.runtime.getURL(path) },
    onDisconnect: { addListener: (cb) => { onDisconnect = cb; } },
    postMessage: (event) => events.push(event), disconnect: () => onDisconnect?.() };
};
const badPort = makePort(11, "popup.html#shortcuts");
connectListener(badPort);
assert.deepEqual(badPort.events, []);
const port = makePort(11, "options.html#shortcuts");
connectListener(port);
assert.deepEqual(port.events, [{ type: "ready" }]);
moves.length = history.length = creations.length = updates.length = 0;
await listener("arrow-right", tabs[1]);
await listener("history-back", tabs[1]);
await listener("new-tab-end", tabs[1]);
assert.deepEqual(port.events.slice(1).map(({ command }) => command), ["arrow-right", "history-back", "new-tab-end"]);
assert.equal(port.events[1].layout, "horizontal");
assert.equal(port.events[1].action, "switchForward");
assert.deepEqual([moves, updates, history, creations], [[], [], [], []]);
await listener("history-back", tabs[0]);
assert.deepEqual(history, [[10, "back"]], "another tab is unaffected");
port.disconnect();
await listener("history-back", tabs[1]);
assert.deepEqual(history, [[10, "back"], [11, "back"]], "disconnection restores the command");
const expiring = makePort(11, "options.html");
connectListener(expiring);
const originalNow = Date.now;
try {
  Date.now = () => originalNow() + 46000;
  await listener("history-back", tabs[1]);
  assert.deepEqual(history.at(-1), [11, "back"], "expiry restores the command without waiting for a timer");
} finally {
  Date.now = originalNow;
  expiring.disconnect();
}

async function closeReordered({ direction, moveId = 11, toIndex = 2, closing = false, initialIndex = 1, pinned = false }) {
  setActive(initialIndex, 4);
  if (pinned) {
    // Movement stays in its legal browser segment; selecting a neighbor can
    // cross the pinned/group boundary without modifying either relationship.
    tabs[0].pinned = tabs[1].pinned = true;
    tabs[2].pinned = tabs[3].pinned = false;
    tabs[2].groupId = tabs[3].groupId = 7;
  }
  const activeId = tabs.find(tab => tab.active).id;
  await activatedListener({ tabId: activeId, windowId: 42 });
  const fromIndex = tabs.findIndex(tab => tab.id === moveId);
  const updated = [...tabs];
  updated.splice(toIndex, 0, ...updated.splice(fromIndex, 1));
  // Browser-returned snapshots are not live: reindex fresh tab objects.
  tabs = updated.map((tab, index) => ({ ...tab, index }));
  movedListener(moveId, { fromIndex, toIndex, windowId: 42 });
  return closeFixture(activeId, direction, closing);
}
async function closeFixture(activeId, direction, closing = false) {
  tabs = tabs.filter(tab => tab.id !== activeId).map((tab, index) => ({ ...tab, index }));
  updates.length = 0;
  settings.closeDirection = direction;
  await removedListener(activeId, { isWindowClosing: closing, windowId: 42 });
  return [...updates];
}
assert.deepEqual(await closeReordered({ direction: "forward" }), [[13, { active: true }]]);
assert.deepEqual(await closeReordered({ direction: "backward" }), [[12, { active: true }]]);
assert.deepEqual(await closeReordered({ direction: "forward", moveId: 10, toIndex: 2 }), [[12, { active: true }]], "neighbor crosses active moving forward");
assert.deepEqual(await closeReordered({ direction: "backward", moveId: 13, toIndex: 0 }), [[10, { active: true }]], "neighbor crosses active moving backward");
assert.deepEqual(await closeReordered({ direction: "forward", moveId: 10, toIndex: 0 }), [[12, { active: true }]], "a move that does not cross the active position leaves it unchanged");
assert.deepEqual(await closeReordered({ direction: "forward", toIndex: 3 }), [], "no right neighbor");
assert.deepEqual(await closeReordered({ direction: "backward", toIndex: 0 }), [], "no left neighbor");
assert.deepEqual(await closeReordered({ direction: "browser" }), [], "the Browser default never overrides native selection");
assert.deepEqual(await closeReordered({ direction: "backward", closing: true }), [], "window close does not activate another tab");
assert.deepEqual(await closeReordered({ direction: "forward", pinned: true, moveId: 10, toIndex: 1 }), [[10, { active: true }]], "reorder within pinned tabs keeps the real next neighbor");
assert.deepEqual(await closeReordered({ direction: "forward", pinned: true, moveId: 11, toIndex: 1 }), [[12, { active: true }]], "may select across the existing pinned/group boundary without editing either");
setActive(1, 4);
await activatedListener({ tabId: 11, windowId: 42 });
tabs = tabs.filter(tab => tab.id !== 10).map((tab, index) => ({ ...tab, index }));
detachedListener(10, { oldWindowId: 42, oldPosition: 0 });
assert.deepEqual(await closeFixture(11, "forward"), [[12, { active: true }]], "detaching before the active tab shifts left");
setActive(1, 4);
await activatedListener({ tabId: 11, windowId: 42 });
tabs = [{ id: 20, windowId: 42, active: false }, ...tabs].map((tab, index) => ({ ...tab, index }));
attachedListener(20, { newWindowId: 42, newPosition: 0 });
assert.deepEqual(await closeFixture(11, "backward"), [[10, { active: true }]], "attaching before the active tab shifts right");
