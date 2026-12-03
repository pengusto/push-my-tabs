# Changelog

All notable user-facing changes to Push My Tabs are documented here.

## Unreleased

### Fixed

- Keep the chosen left/right close direction correct after reordering tabs or moving a neighbor between windows.

- When Brave cannot provide tab orientation, choose tabs on top (recommended) or at the side with one click in the popup. No default is saved for you.

- Show a short result when a tab move reaches the strip edge, a pinned boundary, or a tab group boundary.

- Ask for an explicit layout on Brave instead of letting collapsed vertical tabs or a sidebar reverse directional shortcuts.

### Changed

- Bring back a richer purple Matrix background, with a pause control and reduced-motion support.
- Use official browser and GitHub logos, with matching black or white browser-logo backgrounds for each theme.
- Redesign the landing page around side-by-side interactive tab examples, with purple styling, dark mode by default and a remembered light-mode toggle.

### Added

- Practice keyboard shortcuts in full settings without moving tabs. The panel only confirms commands received by Push My Tabs and ends automatically.

- Add an optional keyboard-friendly TabLoop chooser inside the extension popup, without requesting additional tab metadata.

- Limit TabLoop to the current window with an optional scope setting.

- Add an optional GitHub Sponsors link in the repository and README translations.

## 1.3.4 - 2026-10-26
### Improved

- Show the window and real strip position in the recent-tab chooser so untitled and same-title tabs are easier to distinguish.

- Mark shortcuts supplied at installation separately from optional recommendations and current assignments.
- Arrange shortcut functions in two compact columns, falling back to one column in narrow views.
- Show each command's assigned/unassigned state and optional recommendation on Chrome and Firefox, with a live assignment count and TabLoop shortcuts first.
- Keep recommendations focused on direction keys, TabLoop and new-tab placement; remove conflicting browser-history suggestions and leave less common actions without a standard recommendation.

## 1.3.3 - 2026-10-26
### Improved

- Reuse layout confirmations across sites by default, with a small allowance for measurement changes; site and path exceptions remain available.
- Ask for confirmation near detection thresholds or when nearby saved layouts disagree, instead of prematurely reversing directional shortcuts.

## 1.3.2 - 2026-10-25
### Changed

- Enlarge the Wingman extension icon and remove its dark background, retaining the separate tiny toolbar drawing.

## 1.3.1 - 2026-10-25
### Changed

- Refresh the extension icon with the purple Wingman penguin, including a simplified small toolbar version.
- Match website logos, favicons and touch icons to Wingman and add structured website information.

### Added

- Prepare a five-screen store presentation of Navigation, TabLoop, Layout, Shortcuts and Settings.
- Add the English penguin launch spot with Wingman branding and credited music.

### Fixed

- Make release retries reuse the exact published source and packages.
- Correct automated Chrome Store authentication and clarify missing Google Cloud authorization.

## 1.3.0 - 2026-10-24
### Changed

- Replace the bulky popup and settings with five shared sidebar views: Navigation, TabLoop, Layout, Shortcut bindings, and Settings.
- Name recently used open-tab cycling TabLoop, with normal, reverse, and quick actions in its own view.
- Refresh the extension and website with the purple Push P logo, a complete logo kit, and clearer README artwork and translations.

### Improved

- Display actual shortcut assignments with native Mac symbols or Windows/Linux labels, using the browser's operating-system information.
- Distinguish native layout detection, automatic estimates, and manually set layouts. Handle Zen separately instead of trusting its inherited Firefox setting.
- Keep settings and shortcut setup reachable during uncertain detection; simplify Firefox editing with optional suggestions and Chrome's native editor.
- Prepare releases and submit Chrome/Firefox updates from GitHub Actions after one-time publisher setup, with checksums and explicit review status.

### Fixed

- Await settings saves and tab-action acknowledgements, preserve the target tab, and keep failed actions available for retry.
- Activate remembered site/geometry layouts immediately by saving Automatic mode with the confirmation.
- Show supported manual private-window setup instructions in Firefox and Zen instead of opening a blocked browser URL.

## 1.2.0 - 2026-09-20

### Changed

- Use the browser's native post-close tab selection by default, replacing the opener-based options while retaining previous and next overrides.
- Separate the four ready-to-use direction shortcuts from optional commands and show their actual browser assignments in the popup.
- Explain Chrome's native vertical-tab controls in the popup and settings.

### Fixed

- Hide missing shortcut recommendations instead of showing an undefined value.

## 1.1.0 - 2026-08-11

### Added

- Show a shortcut assignment summary and include all tab commands in the settings page.
- Add popup quick actions for first/last tab navigation, moving, duplicating, pinning, muting, and moving a tab to a new window.
- Add matching Chrome and Firefox commands for the new tab actions.
- Add next/previous window switching and moving the current tab to the next window.
- Introduce Molebyte as the Push My Tabs mascot in the README and optional Chrome Web Store promotional artwork.
- Choose whether closing the active tab selects the tab before or after it.
- Assign dedicated shortcuts for browser history back and forward.
- Open a new tab before, after, or at the end of the current tab strip.
- Show platform-specific recommended shortcuts alongside the current assignments.
- Cycle through recently used tabs across browser windows with quick, normal, and reverse commands.

### Fixed

- Prefer the tab that opened a newly closed active tab, with the configured previous/next tab as fallback.
- Constrain the Chrome popup root so no oversized blank extension area appears to its right.
- Show a thin dark/violet popup scrollbar on the right inside the frame without an outer gutter.
- Keep the popup at its normal content height and scroll only after Chrome's 600px limit.
- Keep the popup size stable after saving a site layout profile.
- Close the popup after opening the full settings page to avoid two extension surfaces overlapping.
- Keep Chrome extension settings in the shared Incognito storage context and explain the user-controlled Incognito permission when it is missing.
- Use Chrome's command tab context so shortcuts continue to target the correct window, including Incognito and multi-window use.
- Ignore missing-window/tab races during startup and activation instead of surfacing them as extension errors.

## 1.0.2 - 2026-07-26

### Added

- Add imprint and website privacy pages to the project website.
- Add Firefox 142+ packaging with exact vertical-tab detection and direct command-shortcut editing.

### Changed

- Refresh the extension, website, favicon, and store artwork with the new directional key logo.

## 1.0.1 - 2026-07-26

### Added

- Remember the current browser geometry for a whole site or only the current path directly from the popup.
- Reuse site and path confirmations in automatic mode and manage learned profiles in settings.

### Fixed

- Keep uncertain New-Tab geometry from silently falling back to horizontal or losing its popup/badge recovery path when only one tab is open.
- Keep the site and path learning buttons visible for forced layouts and while confirming an uncertain automatic result.
- Edit or remove the current site and path profile directly in the popup with compact layout arrows.
- Keep the popup stable instead of reloading and resizing when its first site profile is saved.
- Align layout status arrows with the text and save the current geometry together with the active layout setting.
- Remove the redundant status dot and increase the centered layout arrow for readability.
- Show every saved profile's geometry and layout in settings instead of hiding it behind a count.
- Show the current saved geometry directly in the extension popup's site and path editor.
- Label saved geometry as browser side and top gaps instead of presenting it as a page size.

### Improved

- Replace the original arrow tile with one clean, small-size-safe logo across the extension, website, favicon, screenshots, and store artwork.
- Add the interactive GitHub Pages project website.

## 1.0.0 - 2026-07-23

### Added

- Added automatic browser-language support and a manual language selector for 15 languages, including Arabic and Dari Persian with right-to-left layout and Kurdish (Kurmanji).
- Switch or move tabs with four browser-managed directional shortcuts.
- Choose automatic, forced horizontal, or forced vertical tab layout behavior.
- Use three built-in shortcut presets or configure separate custom mappings for horizontal and vertical layouts.
- Configure whether tab switching wraps at the first and last tab while tab movement remains bounded.
- View and change the active layout mode and shortcut preset from the popup.
- Manage mappings, shortcut bindings, and behavior from the settings page.
- Share the same permission-light core between Chrome and Firefox without access to page content or browsing history.

### Improved

- Made popup and settings controls responsive, keyboard accessible, and readable in light and dark browser themes.
- Clarified detected versus manually forced layouts in the popup.
