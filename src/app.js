import { api, currentContext, isIncognitoAllowed, layoutDetection, loadSettings, listRecentChoices, activateRecentChoice, recommendedAmbiguousLayout, updateCommandShortcut } from "./api.js";
import { ACTIONS, COMMANDS, HISTORY_COMMANDS, RECENT_TAB_COMMANDS, TAB_ACTION_COMMANDS, TAB_CREATION_COMMANDS, saveSiteLayoutHint, selectedAction, siteProfileKey } from "./layout.js";
import { initializeI18n, localizeDocument, message } from "./i18n.js";
import { createTaskRunner, layoutStatusText, recommendedShortcuts } from "./ui.js";
import { platformName, platformOS, shortcutLabel } from "./shortcuts.js";
import { icon } from "./icons.js";

const views = { navigation: "navigationHeading", tabloop: "recentTabsHeading", layout: "layoutHeading", shortcuts: "shortcutsViewHeading", settings: "settingsHeading" };
const recentLabels = { "recent-tab-switch": "recentNormal", "recent-tab-switch-reverse": "recentReverse", "recent-tab-quick-switch": "recentQuick" };
const languages = { browser: "", en: "English", de: "Deutsch", es: "Español", fr: "Français", pt_BR: "Português, Brasil", it: "Italiano", pl: "Polski", tr: "Türkçe", ja: "日本語", zh_CN: "简体中文", ar: "العربية", ru: "Русский", uk: "Українська", ku: "Kurdî, Kurmancî", fa: "فارسی، دری" };
const $ = (selector) => document.querySelector(selector);
const all = (selector) => [...document.querySelectorAll(selector)];

export async function mountApp({ popup }) {
  try {
    const response = await fetch(api.runtime.getURL("app.html"));
    if (!response.ok) throw new Error("Could not load extension interface");
    // Only the packaged template is parsed; all settings and user text use textContent.
    const shell = new DOMParser().parseFromString(await response.text(), "text/html");
    document.body.prepend(...[...shell.body.children].map((node) => document.importNode(node, true)));
    await startApp(popup);
  } catch (error) {
    console.warn("Could not load Push My Tabs:", error);
    const status = $("#save-status") ?? document.body.appendChild(document.createElement("p"));
    status.textContent = message("actionFailed") || "Could not load Push My Tabs.";
    const feedback = $(".feedback");
    if (feedback) feedback.hidden = false;
    const retry = $("#retry-save") ?? document.body.appendChild(document.createElement("button"));
    retry.textContent = message("tryAgain") || "Try again";
    retry.hidden = false;
    retry.onclick = () => location.reload();
  }
}

async function startApp(popup) {
  const settings = await loadSettings();
  await initializeI18n(settings.locale);
  localizeDocument();
  document.title = message(popup ? "extensionName" : "optionsTitle");
  for (const slot of all("[data-icon]")) slot.append(icon(slot.dataset.icon));
  const feedback = $(".feedback");
  const task = createTaskRunner($("#save-status"), $("#retry-save"));
  let feedbackTimer;
  function run(work, options) {
    clearTimeout(feedbackTimer);
    feedback.hidden = false;
    return task(work, options).then((success) => {
      if (!success) feedback.scrollIntoView({ block: "nearest" });
      if (success) feedbackTimer = setTimeout(() => { feedback.hidden = true; }, 2400);
      return success;
    });
  }

  const os = await platformOS();
  const suggestions = recommendedShortcuts(os);
  const canEditHere = typeof api.commands.update === "function";
  const manifest = api.runtime.getManifest();
  let commands = await api.commands.getAll();
  let context;
  try {
    context = await currentContext();
    // The full options page must not target itself when a real browser tab is available.
    if (!popup && context.activeTab?.url?.startsWith(api.runtime.getURL(""))) {
      const target = context.tabs.filter((tab) => !tab.url?.startsWith(api.runtime.getURL(""))).sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))[0];
      context = { ...context, activeTab: target };
    }
  } catch (error) {
    console.warn("Could not read current tab:", error);
    context = { window: {}, tabs: [], activeTab: null };
  }
  let { window: browserWindow, activeTab, tabs } = context;
  const suggestLayout = () => detection.key ? recommendedAmbiguousLayout(browserWindow, activeTab) : null;
  let detection = await layoutDetection(browserWindow, activeTab, settings);
  function initialChoice() {
    if (settings.layoutMode !== "auto") return settings.layoutMode;
    return detection.confidence === "uncertain" ? suggestLayout() : detection.layout;
  }
  let chosenLayout = initialChoice();
  let totalTabs = tabs.length;
  try { totalTabs = (await api.windows.getAll({ populate: true })).reduce((sum, win) => sum + (win.tabs?.length ?? 0), 0); } catch { /* Current-window count remains usable. */ }
  if (activeTab?.id) await api.action.setBadgeText({ tabId: activeTab.id, text: "" }).catch(() => {});

  let practicePort, practiceTimer;
  const practiceStart = $("#shortcut-practice-start");
  const practicePanel = $("#shortcut-practice");
  const practiceResult = $("#shortcut-practice-result");
  const practiceEnd = $("#shortcut-practice-end");
  function finishPractice({ focus = false, unavailable = false } = {}) {
    clearTimeout(practiceTimer);
    const oldPort = practicePort;
    practicePort = null;
    oldPort?.disconnect();
    practiceStart.disabled = false;
    practiceEnd.hidden = true;
    practiceResult.textContent = message(unavailable ? "shortcutPracticeUnavailable" : "shortcutPracticeEnded");
    if (focus) practiceStart.focus({ preventScroll: true });
  }
  if (popup) practiceStart.textContent = message("shortcutPracticeOpen");
  practiceStart.addEventListener("click", async () => {
    if (popup) {
      await run(() => api.tabs.create({ url: api.runtime.getURL("options.html") + "#shortcuts" }));
      return;
    }
    practicePanel.hidden = false;
    practiceStart.disabled = true;
    practiceEnd.hidden = false;
    practiceEnd.focus();
    practiceResult.textContent = message("shortcutPracticeConnecting");
    try {
      const port = api.runtime.connect({ name: "shortcut-practice" });
      practicePort = port;
      port.onDisconnect.addListener(() => {
        if (practicePort === port) finishPractice({ focus: true, unavailable: true });
      });
      port.onMessage.addListener((event) => {
        if (practicePort !== port) return;
        if (event.type === "ready") {
          clearTimeout(practiceTimer);
          practiceTimer = setTimeout(() => finishPractice({ focus: true }), 45000);
          practiceResult.textContent = message("shortcutPracticeWaiting");
        } else if (event.type === "received") {
          const command = commands.find(({ name }) => name === event.command);
          if (!command) return;
          const direction = COMMANDS.includes(event.command);
          const action = direction ? (event.action ? message(ACTIONS[event.action]) : message("shortcutPracticeLayoutUnknown")) : commandLabel(command);
          const orientation = event.layout === "horizontal" || event.layout === "vertical"
            ? message(event.layout === "horizontal" ? "layoutHorizontal" : "layoutVertical") : "";
          practiceResult.textContent = [message("shortcutPracticeReceived"), command.description || command.name,
            orientation, action === command.description ? "" : action].filter(Boolean).join(" · ");
        } else if (event.type === "ended") finishPractice({ focus: true });
      });
      practiceTimer = setTimeout(() => finishPractice({ focus: true, unavailable: true }), 3000);
    } catch { finishPractice({ focus: true, unavailable: true }); }
  });
  practiceEnd.addEventListener("click", () => finishPractice({ focus: true }));
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !practicePort) return;
    event.preventDefault();
    finishPractice({ focus: true });
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && practicePort) finishPractice();
  });
  window.addEventListener("pagehide", () => { if (practicePort) finishPractice(); });
  let currentView;
  function requestedView() {
    const hash = location.hash.slice(1);
    if (["recent-shortcuts", "direction-shortcuts"].includes(hash)) return "shortcuts";
    return Object.hasOwn(views, hash) ? hash : popup ? "navigation" : "settings";
  }
  function navigate(view, { focus = true, group } = {}) {
    if (!Object.hasOwn(views, view)) return;
    if (view !== "shortcuts" && practicePort) finishPractice();
    currentView = view;
    for (const page of all("[data-page]")) page.hidden = page.dataset.page !== view;
    for (const button of all("[data-view]")) {
      if (button.dataset.view === view) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    }
    $("#view-heading").textContent = message(views[view]);
    history.replaceState(null, "", `#${view}`);
    $(".workspace").scrollTop = 0;
    if (focus) $("#view-heading").focus({ preventScroll: true });
    if (group && document.getElementById(group)) {
      const section = document.getElementById(group);
      section.open = true;
      section.scrollIntoView({ block: "nearest" });
      section.querySelector("input, button")?.focus({ preventScroll: true });
    }
  }
  for (const button of all("[data-view]")) {
    button.setAttribute("aria-label", message(button.dataset.label));
    button.addEventListener("click", () => navigate(button.dataset.view));
  }
  for (const button of all("[data-go]")) button.addEventListener("click", () => navigate(button.dataset.go, { group: button.dataset.group }));
  window.addEventListener("hashchange", () => navigate(requestedView()));

  function keycap(raw) {
    const key = document.createElement("kbd");
    key.textContent = shortcutLabel(raw, os) || message("shortcutUnassigned");
    key.classList.toggle("is-unassigned", !raw);
    key.setAttribute("aria-label", shortcutLabel(raw, os, true) || message("shortcutUnassigned"));
    return key;
  }
  function effectiveLayout() { return settings.layoutMode === "auto" ? detection.layout ?? chosenLayout : settings.layoutMode; }
  function needsConfirmation() { return settings.layoutMode === "auto" && detection.confidence === "uncertain"; }
  function commandLabel(command) {
    if (COMMANDS.includes(command.name) && effectiveLayout()) {
      return message(ACTIONS[selectedAction(settings, effectiveLayout(), command.name)]);
    }
    return recentLabels[command.name] ? message(recentLabels[command.name]) : command.description;
  }
  function recentTabCount() {
    return settings.tabLoopScope === "window"
      ? tabs.filter((tab) => tab.windowId === browserWindow.id).length
      : totalTabs;
  }
  function actionRow(command) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "action-row";
    row.dataset.command = command.name;
    row.append(icon(COMMANDS.includes(command.name) ? command.name.slice(6) : RECENT_TAB_COMMANDS.includes(command.name) ? "clock" : "chevron"));
    const name = document.createElement("span");
    name.className = "action-name";
    name.textContent = commandLabel(command);
    row.append(name, keycap(command.shortcut));
    const isDirection = COMMANDS.includes(command.name);
    row.disabled = !activeTab || (isDirection && (needsConfirmation() || selectedAction(settings, effectiveLayout(), command.name) === "none")) || (RECENT_TAB_COMMANDS.includes(command.name) && recentTabCount() < 2);
    row.addEventListener("click", () => run(async () => {
      const result = await api.runtime.sendMessage({ type: "run-command", command: command.name, targetTabId: activeTab?.id });
      if (result?.needsConfirmation) {
        const latest = await currentContext(activeTab);
        browserWindow = latest.window;
        activeTab = latest.activeTab;
        tabs = latest.tabs;
        await redetect();
        navigate("layout");
        return;
      }
      if (!result?.ok) throw new Error(result?.error || "Command not completed");
      if (result.feedback) {
        const labels = { edge: "moveEdge", pinned: "movePinnedBoundary", group: "moveGroupBoundary", failed: "moveNotCompleted" };
        return { statusKey: labels[result.feedback] };
      }
      if (popup) window.close();
    }, { success: null, failure: "actionFailed" }));
    return row;
  }
  function renderActions() {
    const byName = new Map(commands.map((command) => [command.name, command]));
    $("#mapping-preview").replaceChildren(...COMMANDS.map((name) => byName.get(name)).filter(Boolean).map(actionRow));
    $("#recent-actions").replaceChildren(...RECENT_TAB_COMMANDS.map((name) => byName.get(name)).filter(Boolean).map(actionRow));
    $("#quick-actions").replaceChildren(...[...TAB_CREATION_COMMANDS, ...HISTORY_COMMANDS, ...TAB_ACTION_COMMANDS].map((name) => byName.get(name)).filter(Boolean).map(actionRow));
    const count = COMMANDS.filter((name) => byName.get(name)?.shortcut).length;
    $("#direction-shortcut-status").textContent = `${message("currentMapping")}: ${count}/${COMMANDS.length}`;
    $("#single-tab-help").hidden = recentTabCount() >= 2;
    const preview = needsConfirmation() ? suggestLayout() : detection.layout;
    const status = layoutStatusText(settings, detection, preview);
    for (const id of ["#detected", "#layout-source"]) {
      $(id).replaceChildren(icon(effectiveLayout() === "vertical" ? "vertical" : "navigation"), document.createTextNode(status));
    }
    $("#confirmation-notice").hidden = !needsConfirmation();
    $("#direct-layout-choices").hidden = !singleStepLayout();
    $("#open-layout-confirmation").hidden = singleStepLayout();
    $("#mapping-context").textContent = preview ? message("mappingPreview", message(preview === "vertical" ? "layoutVertical" : "layoutHorizontal")) : message("layoutNeedsConfirmation");
    $("#estimated-help").hidden = settings.layoutMode !== "auto" || !detection.key || !["confident", "uncertain"].includes(detection.confidence);
  }
  async function redetect() {
    detection = await layoutDetection(browserWindow, activeTab, settings);
    chosenLayout = initialChoice();
    renderActions();
    renderLayout();
    renderShortcuts();
  }

  const origin = siteProfileKey(activeTab?.url);
  const path = siteProfileKey(activeTab?.url, "path");
  const singleStepLayout = () => needsConfirmation() && !detection.key;
  let savingInitialLayout = false;
  function renderLayout() {
    const singleStep = singleStepLayout();
    $("#layout-mode").closest("fieldset").hidden = singleStep;
    for (const input of all('[name="layout-mode"]')) input.checked = input.value === settings.layoutMode;
    for (const button of all("[data-layout]")) {
      const horizontal = button.dataset.layout === "horizontal";
      button.lastElementChild.textContent = message(singleStep
        ? (horizontal ? "layoutTabsOnTopRecommended" : "layoutTabsAtSide")
        : (horizontal ? "layoutHorizontal" : "layoutVertical"));
      if (singleStep) button.removeAttribute("aria-pressed");
      else button.setAttribute("aria-pressed", String(button.dataset.layout === chosenLayout));
      button.setAttribute("aria-disabled", String(singleStep && (savingInitialLayout || !activeTab)));
    }
    for (const button of all("[data-direct-layout]")) button.setAttribute("aria-disabled", String(savingInitialLayout || !activeTab));
    const hasGeometry = Boolean(detection.key);
    const siteScope = $("#profile-scope").value !== "geometry";
    $("#scope-field").hidden = !origin || !hasGeometry;
    $("#site-host").textContent = origin ? $("#profile-scope").value === "path" ? path : origin : "";
    $("#site-host").hidden = !siteScope;
    $("#site-heading").textContent = origin && hasGeometry && siteScope ? message("currentSiteHeading") : message("layoutNeedsConfirmation");
    $("#confirmation-scope").textContent = origin && hasGeometry && siteScope
      ? message("confirmationSite", new URL(origin).host)
      : hasGeometry ? message("confirmationGeometry") : message("confirmationManual");
    $("#confirmation-auto-help").hidden = !hasGeometry || settings.layoutMode === "auto";
    $("#remember-layout").hidden = singleStep;
    $("#remember-layout").disabled = singleStep || !activeTab || !chosenLayout;
    renderProfiles();
  }
  for (const input of all('[name="layout-mode"]')) input.addEventListener("change", () => {
    const value = input.value;
    run(async () => {
      await api.storage.local.set({ layoutMode: value });
      settings.layoutMode = value;
      await redetect();
    });
  });
  function saveInitialLayout(layout) {
    if (!activeTab || savingInitialLayout || !singleStepLayout()) return;
    run(async () => {
      if (!activeTab || savingInitialLayout || !singleStepLayout()) return;
      savingInitialLayout = true;
      renderLayout();
      try {
        await api.storage.local.set({ layoutMode: layout });
        settings.layoutMode = layout;
        await redetect();
        if (currentView === "layout" || currentView === "navigation") navigate("navigation");
      } finally {
        savingInitialLayout = false;
        renderLayout();
      }
    });
  }
  for (const button of all("[data-direct-layout]")) button.addEventListener("click", () => saveInitialLayout(button.dataset.directLayout));
  for (const button of all("[data-layout]")) button.addEventListener("click", () => {
    const layout = button.dataset.layout;
    if (singleStepLayout()) saveInitialLayout(layout);
    else {
      chosenLayout = layout;
      renderLayout();
    }
  });
  $("#profile-scope").addEventListener("change", renderLayout);
  $("#remember-layout").addEventListener("click", () => {
    const layout = chosenLayout;
    if (!activeTab || !layout || singleStepLayout()) return;
    const scope = $("#profile-scope").value;
    run(async () => {
      if (origin && detection.key && scope !== "geometry") {
        const next = { ...settings, siteProfiles: { ...settings.siteProfiles } };
        saveSiteLayoutHint(next, activeTab, detection.key, layout, scope);
        await api.storage.local.set({ siteProfiles: next.siteProfiles, layoutMode: "auto" });
        settings.siteProfiles = next.siteProfiles;
        settings.layoutMode = "auto";
      } else if (detection.key) {
        const hints = { ...settings.layoutHints, [detection.key]: layout };
        const profiles = { ...settings.siteProfiles };
        // The confirmation must also take effect on this tab if an older
        // site/path confirmation would otherwise override the shared hint.
        for (const profile of [origin, path]) {
          if (profiles[profile]?.[detection.key]) profiles[profile] = { ...profiles[profile], [detection.key]: layout };
        }
        await api.storage.local.set({ layoutHints: hints, siteProfiles: profiles, layoutMode: "auto" });
        settings.layoutHints = hints;
        settings.siteProfiles = profiles;
        settings.layoutMode = "auto";
      } else {
        await api.storage.local.set({ layoutMode: layout });
        settings.layoutMode = layout;
      }
      await redetect();
    });
  });
  function profileRow(label, key, layout, remove) {
    const row = document.createElement("div");
    row.className = "profile-row";
    const text = document.createElement("p");
    text.textContent = label;
    const detail = document.createElement("small");
    detail.textContent = `${message(layout === "vertical" ? "layoutVertical" : "layoutHorizontal")} · ${message("geometryMeasure", key.split(":"))}`;
    text.append(detail);
    const button = document.createElement("button");
    button.type = "button";
    button.append(icon("close"));
    button.setAttribute("aria-label", `${message("removeProfile")}: ${label} · ${detail.textContent}`);
    button.addEventListener("click", () => run(remove));
    row.append(text, button);
    return row;
  }
  function renderProfiles() {
    const siteRows = [];
    for (const [profile, hints] of Object.entries(settings.siteProfiles).sort(([a], [b]) => a.localeCompare(b))) {
      for (const [key, layout] of Object.entries(hints)) siteRows.push(profileRow(profile, key, layout, async () => {
        const next = { ...settings.siteProfiles, [profile]: { ...settings.siteProfiles[profile] } };
        delete next[profile][key];
        if (!Object.keys(next[profile]).length) delete next[profile];
        await api.storage.local.set({ siteProfiles: next });
        settings.siteProfiles = next;
        await redetect();
      }));
    }
    $("#site-profiles").replaceChildren(...siteRows);
    $("#geometry-profiles").replaceChildren(...Object.entries(settings.layoutHints).map(([key, layout]) => profileRow(message("layoutAuto"), key, layout, async () => {
      const hints = { ...settings.layoutHints };
      delete hints[key];
      await api.storage.local.set({ layoutHints: hints });
      settings.layoutHints = hints;
      await redetect();
    })));
    $("#clear-layout-hints").hidden = !Object.keys(settings.layoutHints).length;
    $("#saved-profiles").hidden = !siteRows.length && !Object.keys(settings.layoutHints).length;
  }
  $("#clear-layout-hints").addEventListener("click", () => run(async () => {
    await api.storage.local.set({ layoutHints: {} });
    settings.layoutHints = {};
    await redetect();
  }));

  function renderShortcuts() {
    const targets = [[$("#shortcuts"), COMMANDS], [$("#recent-commands"), RECENT_TAB_COMMANDS], [$("#optional-commands"), [...HISTORY_COMMANDS, ...TAB_CREATION_COMMANDS, ...TAB_ACTION_COMMANDS]]];
    const supported = targets.flatMap(([, names]) => names).map(name => commands.find(command => command.name === name)).filter(Boolean);
    $("#shortcut-summary").textContent = message("shortcutAssignmentSummary", [supported.filter(command => command.shortcut?.trim()).length, supported.length]);
    for (const [container, names] of targets) {
      container.replaceChildren(...names.map((name) => commands.find((command) => command.name === name)).filter(Boolean).map((command) => {
        const row = document.createElement("div");
        row.className = "shortcut-row";
        row.dataset.shortcut = command.name;
        const line = document.createElement("div");
        line.className = "shortcut-line";
        const name = document.createElement("span");
        name.className = "shortcut-name";
        const label = document.createElement("strong");
        label.textContent = commandLabel(command);
        name.append(label);
        const defaults = manifest.commands?.[command.name]?.suggested_key;
        const defaultKey = defaults?.[os] || defaults?.default;
        if (defaultKey) {
          const badge = document.createElement("small");
          badge.className = "shortcut-default";
          badge.textContent = message("shortcutInstallDefault");
          badge.title = message("shortcutInstallDefaultHelp", shortcutLabel(defaultKey, os));
          name.append(badge);
        }
        const assignment = document.createElement("small");
        assignment.className = "shortcut-assignment";
        assignment.textContent = message(command.shortcut?.trim() ? "shortcutAssigned" : "shortcutUnassigned");
        name.append(assignment);
        if (COMMANDS.includes(command.name) && settings.layoutMode === "auto") {
          const horizontal = message(ACTIONS[selectedAction(settings, "horizontal", command.name)]);
          const vertical = message(ACTIONS[selectedAction(settings, "vertical", command.name)]);
          if (horizontal !== vertical) {
            const effect = document.createElement("small");
            effect.className = "effective-action sr-only";
            effect.textContent = `${message("layoutHorizontal")}: ${horizontal} · ${message("layoutVertical")}: ${vertical}`;
            name.append(effect);
          }
        }
        line.append(name, keycap(command.shortcut));
        row.append(line);
        const recommendation = document.createElement("p");
        recommendation.className = "shortcut-recommendation quiet";
        recommendation.textContent = suggestions[command.name]
          ? message("shortcutRecommended", shortcutLabel(suggestions[command.name], os))
          : message("shortcutNoRecommendation");
        row.append(recommendation);
        if (canEditHere) {
          const controls = document.createElement("div");
          controls.className = "shortcut-controls";
          const input = document.createElement("input");
          input.value = command.shortcut || "";
          input.placeholder = message("shortcutUnassigned");
          input.setAttribute("aria-label", `${commandLabel(command)} · ${message("shortcutsViewHeading")}`);
          const error = document.createElement("p");
          error.className = "shortcut-error";
          error.setAttribute("role", "status");
          error.hidden = true;
          function save(value) {
            run(async () => {
              try {
                await updateCommandShortcut(command.name, value);
                commands = await api.commands.getAll();
                renderActions();
                // Preserve the focused input and pointer target while updating native results.
                for (const current of commands) {
                  const existing = document.querySelector(`[data-shortcut="${current.name}"]`);
                  existing?.querySelector("kbd")?.replaceWith(keycap(current.shortcut));
                  const assignment = existing?.querySelector(".shortcut-assignment");
                  if (assignment) assignment.textContent = message(current.shortcut?.trim() ? "shortcutAssigned" : "shortcutUnassigned");
                  const field = existing?.querySelector("input");
                  if (field && (field === input || document.activeElement !== field)) field.value = current.shortcut || "";
                }
                $("#shortcut-summary").textContent = message("shortcutAssignmentSummary", [commands.filter(command => supported.some(item => item.name === command.name) && command.shortcut?.trim()).length, supported.length]);
                input.removeAttribute("aria-invalid");
                error.hidden = true;
              } catch (failure) {
                input.setAttribute("aria-invalid", "true");
                error.textContent = message("shortcutSaveFailed", failure.message);
                error.hidden = false;
                throw failure;
              }
            }, { success: "shortcutSaved", failure: "shortcutSaveFailed" });
          }
          input.addEventListener("change", () => save(input.value));
          controls.append(input);
          if (suggestions[command.name]) {
            const use = document.createElement("button");
            use.className = "text-button";
            use.type = "button";
            use.textContent = `${message("useShortcutSuggestion")} ${shortcutLabel(suggestions[command.name], os)}`;
            use.addEventListener("click", () => save(suggestions[command.name]));
            controls.append(use);
          }
          row.append(controls, error);
        }
        return row;
      }));
    }
  }
  $("#shortcut-settings").hidden = canEditHere;
  $("#shortcut-help").textContent = message(canEditHere ? "shortcutHelpFirefox" : "shortcutHelpChrome");
  $("#shortcut-settings").addEventListener("click", () => run(async () => {
    await api.tabs.create({ url: "chrome://extensions/shortcuts" });
    if (popup) window.close();
  }, { success: null, failure: "actionFailed" }));
  $("#platform-caption").textContent = platformName(os) || message("platformUnknown");
  $("#key-legend").textContent = os === "mac" ? "⌘ Command · ⌥ Option · ⇧ Shift · ⌃ Control" : "Ctrl · Alt · Shift · ← ↑ ↓ →";
  window.addEventListener("focus", async () => {
    if ($(":focus")?.matches("[data-shortcut] input")) return;
    try {
      commands = await api.commands.getAll();
      renderActions();
      renderShortcuts();
    } catch (error) { console.warn("Could not refresh shortcuts:", error); }
  });

  $("#preset").value = settings.presetId;
  function renderCustom() {
    $("#custom-section").hidden = settings.presetId !== "custom";
    $("#preset").value = settings.presetId;
  }
  function saveSetting(control, key, refresh = false) {
    control.addEventListener("change", () => {
      const value = control.type === "checkbox" ? control.checked : control.value;
      run(async () => {
        await api.storage.local.set({ [key]: value });
        settings[key] = value;
        renderCustom();
        if (refresh) location.reload();
        else { renderActions(); renderShortcuts(); }
      });
    });
  }
  saveSetting($("#preset"), "presetId");
  $("#tabloop-scope").value = settings.tabLoopScope;
  const chooserOpen = $("#open-recent-chooser");
  chooserOpen.hidden = !popup;
  const chooser = $("#recent-chooser");
  const chooserStatus = $("#recent-chooser-status");
  const choices = $("#recent-chooser-candidates");
  let chooserGeneration = 0;
  let chooserOpening = false;
  chooser.addEventListener("close", () => {
    if (chooser.open) return; // A queued close event may follow an immediate reopen.
    chooserGeneration++;
    choices.replaceChildren();
    chooserStatus.textContent = "";
    chooserOpen.focus();
  });
  chooserOpen.addEventListener("click", async () => {
    if (chooserOpening || chooser.open) return;
    chooserOpening = true;
    try {
      const current = await currentContext();
      if (!current.activeTab?.id || current.window.id !== browserWindow.id) return;
      const scope = (await loadSettings()).tabLoopScope;
      const candidates = await listRecentChoices(current, scope);
      const generation = ++chooserGeneration;
      let selecting = false;
      const currentRequest = () => chooser.open && generation === chooserGeneration;
      // Number only the eligible windows in this opening of the chooser.
      // Browser window IDs never appear in the UI or get persisted.
      const otherWindows = new Map();
      choices.replaceChildren(...candidates.map((candidate, index) => {
        const button = document.createElement("button");
        button.className = "action-row";
        button.type = "button";
        const here = candidate.windowId === current.window.id;
        if (!here && !otherWindows.has(candidate.windowId)) otherWindows.set(candidate.windowId, otherWindows.size + 1);
        const windowLabel = here ? message("recentChooserThisWindow")
          : message("recentChooserOtherWindow", String(otherWindows.get(candidate.windowId)));
        const hasIndex = Number.isInteger(candidate.index) && candidate.index >= 0;
        const position = hasIndex
          ? message("recentChooserPosition", String(candidate.index + 1))
          : message("recentChooserListPosition", String(index + 1));
        const title = candidate.title?.trim();
        if (title) {
          const label = document.createElement("bdi");
          label.className = "recent-chooser-title";
          label.textContent = title;
          button.append(label);
        }
        const detail = document.createElement("span");
        detail.className = "recent-chooser-context";
        detail.textContent = `${windowLabel} · ${position}`;
        button.append(detail);
        button.addEventListener("click", async () => {
          if (selecting) return;
          selecting = true;
          try {
            if (await activateRecentChoice(current, candidate, scope, currentRequest)) {
              if (currentRequest()) chooser.close();
              window.close();
              return;
            }
          } catch { /* A tab may disappear between lookup and activation. */ }
          if (currentRequest()) {
            chooserStatus.textContent = message("recentChooserStale");
            const next = button.nextElementSibling || button.previousElementSibling || chooser.querySelector("form button");
            button.remove();
            next.focus();
          }
          selecting = false;
        });
        return button;
      }));
      chooserStatus.textContent = candidates.length ? "" : message("singleTabHelp");
      chooser.showModal();
      (choices.firstElementChild || chooser.querySelector("form button")).focus();
    } catch (error) { console.warn("Could not load TabLoop choices:", error); }
    finally { chooserOpening = false; }
  });
  chooser.addEventListener("keydown", (event) => {
    if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
    const buttons = [...choices.children];
    if (!buttons.length) return;
    event.preventDefault();
    const i = buttons.indexOf(document.activeElement);
    const next = i < 0 ? (event.key === "ArrowDown" ? 0 : buttons.length - 1)
      : (i + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next].focus();
  });
  saveSetting($("#tabloop-scope"), "tabLoopScope");
  for (const layout of ["horizontal", "vertical"]) {
    const mapping = $(`[data-mapping="${layout}"]`);
    for (const command of COMMANDS) {
      const label = document.createElement("label");
      label.append(icon(command.slice(6)));
      const select = document.createElement("select");
      select.setAttribute("aria-label", `${message(layout === "horizontal" ? "layoutHorizontal" : "layoutVertical")} · ${message({ "arrow-left": "directionLeft", "arrow-right": "directionRight", "arrow-up": "directionUp", "arrow-down": "directionDown" }[command])}`);
      for (const [value, key] of Object.entries(ACTIONS)) select.add(new Option(message(key), value));
      select.value = settings.customPreset[layout][command];
      select.addEventListener("change", () => {
        const value = select.value;
        run(async () => {
          const customPreset = { ...settings.customPreset, [layout]: { ...settings.customPreset[layout], [command]: value } };
          await api.storage.local.set({ customPreset, presetId: "custom" });
          settings.customPreset = customPreset;
          settings.presetId = "custom";
          renderCustom(); renderActions(); renderShortcuts();
        });
      });
      label.append(select);
      mapping.append(label);
    }
  }
  renderCustom();

  for (const [value, name] of Object.entries(languages)) $("#language").add(new Option(value === "browser" ? message("languageBrowser").replace(/^🌐\s*/, "") : name, value));
  $("#language").value = settings.locale;
  $("#wrap").checked = settings.wrapSwitching;
  $("#close-direction").value = settings.closeDirection;
  saveSetting($("#language"), "locale", true);
  saveSetting($("#wrap"), "wrapSwitching");
  saveSetting($("#close-direction"), "closeDirection");

  let privateAccess = null;
  try { if (api.extension?.isAllowedIncognitoAccess) privateAccess = await api.extension.isAllowedIncognitoAccess(); } catch { /* Show unknown rather than claiming permission. */ }
  $("#private-status").textContent = message(privateAccess === true ? "privateAllowed" : privateAccess === false ? "privateDenied" : "privateUnknown");
  $("#incognito-warning").hidden = !activeTab?.incognito || await isIncognitoAllowed(activeTab);
  $("#private-help").hidden = !canEditHere;
  if (canEditHere) $("#incognito-warning p").textContent = message("privateFirefoxHelp");
  for (const button of all("[data-open-permissions]")) {
    // Firefox/Zen reject privileged about: URLs opened through tabs.create.
    button.hidden = canEditHere;
    if (!canEditHere) button.addEventListener("click", () => run(async () => {
      await api.tabs.create({ url: `chrome://extensions/?id=${api.runtime.id}` });
      if (popup) window.close();
    }, { success: null, failure: "actionFailed" }));
  }
  $("#app-version").textContent = `Push My Tabs ${manifest.version}`;
  if (manifest.homepage_url) $("#project-link").href = manifest.homepage_url;
  else $("#project-link").hidden = true;

  renderActions(); renderLayout(); renderShortcuts();
  const initialGroup = location.hash === "#recent-shortcuts" ? "recent-shortcuts" : null;
  navigate(requestedView(), { focus: false, group: initialGroup });
}
