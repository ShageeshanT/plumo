# Plumo redesign: build spec

Plumo's interface is being rebuilt. The previous one (the Berry admin template on MUI) was
rejected by the owner because it reads as machine-generated. This document is the brief for
everyone working on the rebuild. Read all of it before writing code.

**The reference is `design/sample-dashboard.html`** (screenshots: `design/sample-light.png`,
`design/sample-dark.png`). The owner approved that page. Open it, read its CSS, and match it:
the same sizes, spacing, borders, colours and tone. When this document and the sample
disagree, the sample wins.

## What made the old interface look generated (never do these)

- Gradient cards, purple or violet anything, decorative circles or blobs, glows, glass.
- Sparkle, wand, star, bolt or robot icons to mean "AI". Emoji anywhere, including in code
  (`App.tsx` currently renders a folder emoji).
- The logo or mascot inside the app. It appears in the window's title bar (Windows draws
  that) and nowhere else.
- A centred empty state with an icon, a greeting question and suggestion pills.
- Taglines and filler copy ("A clearer view of your data", "Welcome to…", "Let's get started").
- Pill chips for everything, drop shadows on cards, Title Case buttons.
- Template furniture: a fake search field, a profile avatar chip, a floating settings gear.
- Smoothed chart lines, pale pie charts, chart toolbars, a legend drawn as large squares.

## Design rules

**Colour.** The interface is ink on paper: `--bg`, `--side`, `--ink`, `--ink-2`, `--ink-3`,
`--border`, `--fill`. Colour belongs to data only (`--series-*`, `--seq-*`) and to status text
(`--pos`, `--neg`, `--warn`). The one solid button is ink (`--btn-bg`). All values come from
`src/styles/tokens.css`. Never write a hex colour, `rgb()` or a named colour in a component.

**Light and dark.** Both must be designed, not inverted. `useTheme()` in `src/ui/theme.ts`
gives `mode` (`system`, `light`, `dark`), `resolved` and `setMode`. CSS reads tokens, so most
components need nothing. Code that turns a token into a string (charts) re-reads on `resolved`.

**Type.** Inter (bundled through `@fontsource/inter`, weights 400, 500, 600), set on `body`.
Sizes come from the tokens: 13px body, 12px secondary, 11px small labels and axis ticks, 15px
for the dashboard's finding, 20px page title, 24px key figures. Weights: 400 body, 500 for
emphasis and buttons, 600 for titles and figures. Never 700. Negative tracking only on the
20px and 24px sizes. Use `font-variant-numeric: tabular-nums` for numbers in columns, tables
and axis ticks. Uppercase appears in exactly one place: 11px sidebar section labels.

**Shape.** 1px borders in `--border`, no shadows on anything that sits in the page. Only
floating layers (menus, popovers, dialogs, tooltips, toasts) get `--shadow-pop` and the
`--raised` surface. Radii: panels and inputs 8px, buttons and rows 6px, dialogs 12px.

**Density.** Controls are 30px tall (26px for icon buttons inside a panel header). Sidebar rows
have 6px vertical padding. Panels have 14px to 16px inner padding. Sections sit 16px apart.

**Icons.** `@tabler/icons-react`, 16px, stroke 1.6, `currentColor`. Use an icon only where it
names an action or an object (folder, search, refresh, download, more, close). No icon beside
a heading, and none as decoration.

**Motion.** 120ms to 180ms opacity and small transform changes with `--ease`. No bouncing, no
staggered entrances, no count-up numbers. Charts may draw in once, quickly. Everything
respects `prefers-reduced-motion`.

**Words.** Sentence case everywhere. No exclamation marks. Say what a thing does: "Open a
folder", "Ask for a change", "Refresh". Errors say what happened and what to do next, in
plain words. Numbers before adjectives ("6 charts · 3.2 s"). Never address the user with a
greeting.

**Accessibility.** Every control is reachable by keyboard with a visible focus ring
(`outline: 2px solid var(--focus); outline-offset: 2px` on `:focus-visible`). Icon-only buttons
have an `aria-label`. Text contrast is at least 4.5:1 (`--ink-3` is the lightest text colour;
never put text in `--quiet-line` or `--axis`). Do not put text inside coloured chart marks.

## Stack

- React 19, TypeScript, Vite. Styling is plain CSS in CSS modules (`Thing.module.css` beside
  `Thing.tsx`) reading tokens. No CSS-in-JS, no utility classes, no inline `style` except for
  values that are data (a bar's width).
- Behaviour for menus, dialogs, popovers, tooltips, switches and selects comes from the
  `radix-ui` package (already installed), wrapped once in `src/ui/`. Feature code imports from
  `src/ui`, never from `radix-ui` directly.
- Charts are ECharts 6 (already installed), used only inside `src/viz/`.
- Leaving the project at integration: `@mui/*`, `@emotion/*`, `apexcharts`,
  `react-apexcharts`, `framer-motion`, `simplebar-react`, `material-ui-popup-state`,
  `lodash-es`, `@fontsource/roboto`, `@fontsource/poppins`, and the whole `src/berry/` folder.
  New code must not import any of them.
- **Do not add dependencies.** If you believe one is needed, stop and say so in your report.

## The app

The window uses the native Windows title bar (icon and "Plumo"). Do not build a title bar.
Below it: a 296px sidebar on `--side` with a right border, and the main area on `--bg`, which
scrolls. There is no header bar.

### Sidebar, top to bottom

1. **Folder button.** Folder icon, folder name (600), "3 files · 14,448 rows" under it, a
   selector chevron. Opens a menu: recent folders, "Open another folder…", and a "Watch for
   changes" switch item. Beside it, a settings icon button that opens Settings.
2. **Search row.** "Search" with a `Ctrl K` key hint. Opens the command palette.
3. **Dashboards.** Section label with a "+" button (new dashboard). One row per saved
   dashboard, pinned first with a small pin icon. The open one is highlighted. Each row shows a
   "more" button on hover or focus: Rename (inline edit), Duplicate, Pin or Unpin, Delete (asks
   to confirm).
4. **Tables.** Section label with a count, collapsed by default. Expanded: one row per table,
   name and row count. Clicking a row opens the table preview.
5. **Conversation** for the open dashboard (fills the remaining height, scrolls). The
   question in a `--fill-strong` box. The reply as plain text: "Built from 3 tables." plus any
   notes about widgets that were left out, then a quiet meta line "6 charts · 3.2 s · ChatGPT".
   Later turns: "Updated the dashboard." Under the last reply: "Undo" as a text button when
   available, then "Ask next" with the follow-up questions as plain rows.
   While building: the question, then the progress steps as a plain list (finished steps in
   `--ink-3`, the current one in `--ink` with a small spinner) and elapsed seconds.
   Errors: the message in `--neg` on `--neg-fill` with a "Try again" button.
   With no dashboard open the conversation area is empty apart from one `--ink-3` line: "Ask a
   question to build a dashboard."
6. **Composer.** A bordered box on `--bg`: a growing textarea ("Ask about your data" with no
   dashboard open, "Ask for a change" with one), and beneath it the provider name as a text
   button (opens Settings; reads "Connect an AI" when none is ready) and the ink send button.
   Enter sends, Shift+Enter adds a line.

Below 900px wide the sidebar collapses to an overlay opened by a button at the top of the
main area.

### Main area states

- **Starting, opening a folder, opening a dashboard:** a small spinner with one line of text,
  top-left aligned with the page padding, not centred in the window.
- **No folder:** a plain page, left-aligned within the page column. Title "Open a folder of
  data", one sentence on what happens next and that files stay on this computer, the ink button
  "Open a folder", and a quiet line listing supported formats. Dropping a folder on the window
  also works; while dragging, the window shows a dashed inset border and "Drop the folder to
  open it".
- **Folder open, no dashboard:** title = folder name, meta "3 tables · 14,448 rows". Then a
  "Tables" panel listing each table (name, rows, column count, the first few column names in
  `--ink-3`), each row opening the preview. Then "Questions to start with": up to four
  generated questions as plain rows that send on click. Skipped files, if any, in a
  `--warn-fill` note.
- **Building:** title "Building the dashboard", the question, and skeleton blocks in the shape
  of the real page (a KPI strip, one wide chart, two half panels). Skeletons are flat `--fill`
  blocks with a slow opacity pulse. Progress text lives in the sidebar, not here.
- **Dashboard:** see below.

### Dashboard page

Column of at most 1128px, padding 26px 32px 56px.

1. **Header.** Title (20px, 600). Meta line: "folder · N charts · updated 4 minutes ago".
   Right: "Refresh", "Export" (menu: PDF, HTML file), and a "more" menu with Undo when available.
2. **Finding.** If the spec has a `hero` widget, its filled `headline` and `body` templates
   render as one 15px paragraph, numbers in weight 600. It is text, not a card. With no hero,
   `spec.summary` takes that place.
3. **Key figures strip.** All `kpi` widgets, in order, in one bordered strip divided by
   hairlines (4 per row; 5 fit in one row; more wrap into a second strip). Each cell: name,
   the figure (24px, 600), a sparkline at the right when the widget has trend data, or a
   meter when it has a `target`, and one line under it: the change against `compare`
   ("+18.2%" in `--pos` or `--neg`, then the widget's `subtitle` in `--ink-3`) or, with a
   target, "$51,400 short of $1.30M".
4. **Panels.** Every other widget in a bordered panel on a 12-column grid, 16px gaps. Sizes:
   `sm` 4, `md` 6, `lg` 8, `full` 12 columns; each row is filled (leftover columns are shared
   out). Panel header: title (13px, 600), subtitle (12px, `--ink-3`), the legend at the right
   when a chart has two or more series, and a "more" button.

"More" menu on every panel: View data, Download CSV, Copy SQL, Edit SQL, Full screen, Remove.
Charts with a sensible alternative also list it at the top of that menu (Line / Area / Columns),
kept locally. A widget whose query failed shows its message in the panel, in `--ink-3`.

### How each widget kind is drawn

| kind | drawn as |
|---|---|
| `kpi` | a cell in the key figures strip |
| `hero` | the finding paragraph |
| `line`, `area` | straight 2px lines (never smoothed), value labelled at the right end of each line (up to 4 series), `target` as a dashed `--quiet-line` series, `area` adds a 10% fill |
| `bar` | columns at most 24px wide, 4px rounded top, square base. With `highlight`, that column is `--series-1` and the others `--series-1-soft` |
| `stacked_bar` | stacked columns, 2px gap between segments, top segment rounded |
| `histogram` | columns that touch (2px gap), numeric x axis |
| `heatmap` | a grid of cells in the `--seq-*` ramp with 2px gaps, `x` across, `series` down, value on hover |
| `scatter` | 8px dots with a 2px `--bg` ring |
| `donut` | a thin ring with 2px gaps and the total in the middle, beside a list of name, value and share |
| `hbar` | a ranked list: name, value, share, and a 6px bar under each row (the sample's "Revenue by region") |
| `breakdown` | the same list; with `target`, each bar is a meter (fill on `--series-1-track`) and the value reads "x of y" |
| `list` | plain rows: label, `detail` under it in `--ink-3`, value at the right |
| `table` | a table: 12px `--ink-3` header, hairline rows, numbers right-aligned in tabular figures, sticky header, at most 360px tall then it scrolls |

Charts: 1px solid gridlines in `--grid`, a baseline in `--axis`, 11px tick labels in
`--ink-3`, y ticks compact ("$120K"). One y axis only. Hovering shows a crosshair and a
tooltip styled like the sample's (`--raised`, 1px border, 6px radius, 12px text). Series
colours are assigned in token order and never by rank; beyond 8 series the rest fold into
"Other" in `--series-other`. Text never takes a series colour.

### Other surfaces

- **Settings** (dialog): AI connections (ChatGPT through Codex, Claude through an API key),
  the privacy switch (share sample values), and appearance (System, Light, Dark).
- **Command palette** (Ctrl+K): a dialog near the top of the window with a search input and
  grouped results: Dashboards, Tables, Actions, and "Ask: <typed text>".
- **Table preview:** a panel sliding in from the right, 560px wide: table name, rows, the
  column list (name, type, distinct count, range) and the first 100 rows.
- **Dialogs** for Edit SQL (monospace textarea, inline error), Full screen (the widget large),
  View data (a table), and confirmations.
- **Toasts:** bottom right, `--raised`, one line, optional action ("Refresh"). Errors use
  `--neg` text. No coloured filled alerts.
- **Print (Export PDF):** hides the sidebar and all controls, prints the dashboard page.

## Data contract (spec v3)

Already applied in `src/types.ts`; the backend is being updated to match:

- `WidgetKind` gains `heatmap` (rows of `x`, `series`, `y[0]`) and `histogram` (rows of numeric
  `x` = bin start, `y[0]` = count).
- `Widget.trend_sql: string | null`: kpi only, a second SELECT returning the value over time,
  oldest first, column 1 the period and column 2 the number. Its result arrives as
  `WidgetData.trend` (`null` when absent or failed).
- `DashboardSpec.theme` is gone. Saved dashboards that still carry it must load.
- `hero` is now the finding: `headline` and `body` are sentences with `{column}` placeholders.

## Working rules for every agent

- **You own only the files your brief lists.** Other agents are editing the rest of the tree at
  the same time. Do not edit, move, reformat or delete files outside your list, even to fix
  an error. If something outside your files blocks you, say so in your report.
- `src/types.ts`, `src/api.ts`, `src/styles/tokens.css` and `src/ui/theme.ts` are fixed
  contracts. Read them; do not change them.
- Type-check with `npx tsc --noEmit -p .` and look only at errors in your own files. Other
  files will have errors while work is in flight; that is expected. Do not run `npm run
  build`, `npm install`, `git` commands that change state, or start servers.
- A dev server is already running at `http://localhost:1420` with a demo backend
  (`src/mock.ts`). Vite serves any HTML file in the project, so a page at
  `design/<name>.html` that loads your module is reachable at
  `http://localhost:1420/design/<name>.html`. If you have browser tools, look at your work in
  both themes before reporting; open your own page in an isolated context and close it when
  done.
- Write code a careful person would be glad to maintain: small components, clear names,
  comments only where the reason is not obvious. No dead code, no TODOs left behind.
- Your final report: what you built (files), what you checked and how, anything unfinished or
  uncertain, and anything another agent or the integrator needs to know (exports, props).
