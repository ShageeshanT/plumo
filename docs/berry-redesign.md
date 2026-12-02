# Berry redesign + new features

> **Latest user direction (overrides anything below that conflicts):**
> 1. **The app is named Plumo.** Use it everywhere: the product name,
>    window title, Cargo package (`plumo`, lib `plumo_lib`), Tauri identifier `dev.plumo.app`,
>    keyring service, `PLUMO_*` environment variables, user agent, prompt text, installer
>    (`install.ps1`), README, docs, workflows and localStorage keys.
> 2. **The logo:** `public/plumo-logo.png` is the full logo (plum icon plus the PLUMO wordmark) and
>    goes in the header where Berry shows its logo. `public/plumo-icon.png` is the round plum icon,
>    for the collapsed sidebar, favicon and empty states.
> 3. **It must look exactly like Berry:** colors, fonts, spacing, cards and **every animation**.
>    Use Berry's source code itself (`.ref/berry/vite/src`): copy its themes, layout, ui-components
>    and dashboard cards nearly verbatim, keeping `.jsx` if easier (`allowJs`), and plug Plumo's
>    data and features into them. Use **ApexCharts with Berry's chart options** for all charts,
>    like Berry, porting the highlight, target and pivot logic from `src/charts.ts`. Use
>    framer-motion, SimpleBar and material-ui-popup-state as Berry does. These npm packages are
>    already installed.
> 4. **The sidebar is the chat** (section below), in Berry's exact sidebar style.

The user picked **Berry** (codedthemes/berry-free-react-admin-template, MIT) as Plumo's
look. Recreate it as exactly as possible, keeping everything Plumo already does.

- **Berry source** (read-only reference, cloned): `.ref/berry/vite/src/`. That covers themes,
  `layout/MainLayout` (Header, Sidebar, MenuList), `layout/Customization`, `ui-component`
  (MainCard, cards, extended), and `views/dashboard` (EarningCard, TotalOrderLineChartCard,
  TotalIncomeDarkCard/LightCard, TotalGrowthBarChart, PopularCard).
- **Screenshots of the live demo:** `.ref/berry-dashboard-top.jpeg` and `.ref/berry-customization.jpeg`.
- **License:** Berry is MIT, so code may be copied and adapted. Keep its copyright notice in
  `THIRD_PARTY_NOTICES.md`, and note at the top of each heavily adapted file which Berry file it
  came from.

## Stack decision

Use what Berry uses so it looks identical:
- `@mui/material` 7 with `@emotion/react` and `@emotion/styled`
- `@tabler/icons-react`
- `@fontsource/roboto`, `@fontsource/inter` and `@fontsource/poppins`. Fonts are bundled because the CSP allows only `'self'`.

Port Berry's theme: palette, typography, shadows, component overrides and `config.js` (default
font Roboto, borderRadius 8). Keep **ECharts** for charts, not ApexCharts, because
`src/charts.ts` has Plumo's highlight, target and pivot logic. Restyle it with the Berry
palette (primary #2196f3 family, secondary #673ab7 family, success, error, warning, grey) and the
Roboto font, matching Berry's ApexCharts look: thin gridlines, rounded bars and legend at the bottom.

## Layout (Berry MainLayout)

**Header** (height and spacing as Berry):
- The header logo is `public/plumo-logo.png`, the plum icon and PLUMO wordmark.
- Berry's tinted square collapse button for the sidebar.
- Berry's search field. Clicking it or pressing Ctrl+K opens the **command palette**. Its tune
  button opens the Ask view.
- On the right: a tinted square icon showing AI connection status (it opens Connections) and
  Berry's avatar chip with a settings icon (it opens Connections).

**Sidebar** (260px wide, collapsible like Berry, with Berry's grouped menu):
- **Dashboards:** "New dashboard", then the saved dashboards. Pinned ones come first with a pin
  icon. Each item has a ⋯ menu with Rename, Duplicate, Pin/Unpin and Delete (with a confirm).
- **Data:** one item per table with its row count. Clicking it opens the **table preview**.
- At the bottom, Berry's "Get Extra Space" card becomes the **folder card**: the folder name,
  "N files · N rows", a Change button and a recent-folders menu (`settings.recent_folders`), plus
  a "Watch for changes" switch.

**Main area:** Berry's rounded content panel on the `grey.100`-style background.

**Customization drawer** (Berry's floating gear button):
- Font: Inter, Poppins or Roboto.
- Border radius: 4–24.
- **Mode:** light or dark.
- **Preset:** Berry default (blue/purple), Lime and Midnight. These map to the spec `theme`
  values paper, lime and midnight. The model's choice is the default for each dashboard, and the
  user's override is stored per dashboard in localStorage, as today.
- Reset.

## Change (user request): the sidebar is the chat

The left sidebar keeps Berry's **exact** look: the same panel, colors, typography, spacing,
collapse behavior, theme and dark mode. Only its content changes: it becomes the **chat** where
the user asks questions. The main area shows the dashboard. It replaces the Dashboards/Data menu
groups and the floating change-request bar.

**Sidebar top:** a "New chat" button (it starts a new dashboard) and a **History** button that
opens a Berry-style menu of saved dashboards, as chats: pinned first, with the ⋯ actions Rename,
Duplicate, Pin and Delete. Next to them, a compact folder chip showing the folder name, with
Change and Recent folders.

**Thread:** one chat per dashboard, built from `doc.question` then `doc.history`.
- User messages are right-aligned bubbles (secondary.light background, secondary.dark text).
- After each one comes an assistant message: plain left-aligned text in Berry body2, such as
  "Built *Revenue and growth*: 7 widgets in 32 s with ChatGPT" for the first answer, and "Updated
  the dashboard" for later ones.
- Notes (left-out widgets) appear as a small warning list in the assistant message.
- The last assistant message ends with the `followups` as clickable chips.
- While building, an assistant "typing" bubble shows the live `gen-progress` steps (a spinner,
  the steps checked off as they finish, and elapsed seconds).
- Errors appear as an error-colored assistant message with Try again.
- Undo appears as a small text button under the last assistant message when `can_undo`.

**Composer** (pinned at the bottom of the sidebar): Berry's outlined multiline input, with
"Ask about your data…" before the first question and "Ask for a change…" after it, plus a send
icon button. Enter sends and Shift+Enter adds a new line. With no dashboard open it builds a new
one (`generate_dashboard` with baseId null). With one open it changes it (baseId = the open dashboard).

**Main area with no dashboard:** a Berry empty state ("Ask a question in the chat to build your
first dashboard") with a summary of the folder's data and suggestion cards that send their question
through the chat.

**Tables:** keep the table preview drawer, opened from the command palette and from a "Data"
icon button in the header that lists the tables.

The sidebar may widen to about 320px so chat text is comfortable. It stays collapsible, and
collapsed it shows only icons (new chat and history).

## Screens

- **Home** (no folder) and **Ask** (folder open, no dashboard): centered Berry MainCards. Ask
  keeps the composer, the suggestion chips and the skipped-files note.
- **Building:** Berry skeleton cards (MUI Skeleton, in the same shapes as the real cards) with
  the progress line and elapsed seconds.
- **Dashboard:**
  - A header row with the title, summary and meta line. On the right: the theme preset
    switch, Undo (when `can_undo`), Refresh and Export (a menu with PDF and HTML).
  - **Follow-up chips** (`spec.followups`) under the header. Clicking one sends it as a change
    request.
  - The floating change-request bar at the bottom, as today but styled like Berry.

## Widget → Berry card mapping

Keep `layoutCells` (src/layout.ts). KPI stacks become Berry's stacked TotalIncome cards.

| Widget | Berry card |
|---|---|
| 1st kpi | **EarningCard**: secondary.dark background, decorative circles, avatar icon and ⋯ menu; the value with a delta avatar arrow; the title below |
| 2nd kpi | **TotalOrderLineChartCard**: primary.dark with circles. If a line or area widget exists, show a white sparkline of its first series |
| other kpis (incl. stacked) | **TotalIncomeDarkCard / TotalIncomeLightCard**, alternating: a small row card with an avatar icon, the value and the title |
| hero | A secondary-gradient card like EarningCard but larger: chip, big value, headline and body |
| bar, stacked_bar, line, area, hbar, scatter | **TotalGrowthBarChart** style MainCard: small grey label (title), large value (the sum or latest of y[0], formatted), a select for the chart variant (for example Bar, Line or Area where it makes sense; local only), then the chart |
| donut | MainCard with the chart and the total in the middle |
| breakdown | MainCard with Berry's LinearProgress rows (label, value, percent) |
| list | **PopularCard**: a title and ⋯ menu, then a secondary.light mini area card for the first row, then rows with the value and a success or error chip arrow (from `compare` if present, else from the rank) |
| table | MainCard with a MUI Table (dense, sticky header) |

Every chart card's ⋯ menu has View data, Download CSV, Copy SQL, Edit SQL, Full screen and
Remove widget:
- **Edit SQL:** a dialog with a monospace textarea that calls `run_widget`, with errors shown inline.
- **Full screen:** a dialog with the widget at large size.
- **Remove widget:** calls `remove_widget`.
- **Download CSV:** uses `chooseSavePath` and `save_text_file`.

## New features (all of them ship)

1. **Command palette** (Ctrl+K or the header search): fuzzy search over dashboards, tables and
   actions (New dashboard, Refresh, Change folder, Connections, Toggle dark mode, Export PDF, Undo),
   plus "Ask AI: <typed text>", which builds a dashboard.
2. **Table preview:** a right drawer with the table's column list (types, distinct counts, ranges)
   and its first 100 rows (`preview_table`).
3. **Widget actions** (above): view data, CSV, copy and edit SQL, full screen, remove.
4. **Follow-up suggestions:** the spec's `followups` field.
5. **Undo:** `undo_dashboard`. Every AI change, SQL edit and removal keeps the previous spec in
   `versions` (max 10).
6. **Dashboard management:** rename, duplicate, pin.
7. **Recent folders:** settings, kept by `open_folder`.
8. **Watch folder:** a backend file watcher. A change emits `folder-changed` with a short message, and
   the UI shows a Berry snackbar, "Files changed · Refresh".
9. **Export:** PDF (`window.print`, print stylesheet) and a standalone HTML file (the dashboard's
   title, summary and every widget's data as tables, inline CSS, via `save_text_file`).
10. **Snackbars** for success and errors (MUI Snackbar, Berry style).
11. **Keyboard shortcuts:** Ctrl+K palette, Ctrl+N new dashboard, Ctrl+R refresh, Ctrl+Z undo,
    Ctrl+P export PDF.

Motion stays: view transitions (`src/motion.ts` `smooth()`), KPI count-up, staggered card entrance
and ECharts animations. Respect `prefers-reduced-motion`.

## Backend contract (already declared in `src/api.ts` and `src/types.ts`)

Commands: `preview_table`, `run_widget`, `remove_widget`, `undo_dashboard`, `rename_dashboard`,
`duplicate_dashboard`, `pin_dashboard`, `save_text_file`, `watch_folder`. Event: `folder-changed`.

New fields:
- `Settings.recent_folders` and `pinned_dashboards`
- `DashboardSpec.followups` (strict schema: required array of strings; prompt: exactly 3 short questions)
- `DashboardDoc.versions`
- `DashboardMeta.pinned` and `can_undo`
- `TablePreview`

All new fields need `#[serde(default)]` so saved dashboards and settings from before still load.
`save_text_file` only writes a path that comes from the save dialog: absolute, with a `.csv`,
`.html` or `.json` extension, and refusing system folders. Add `dialog:allow-save` to
`capabilities/default.json`. The watcher uses the `notify` crate with a 1s debounce, watches only
data-file extensions and ignores Plumo's own cache.
