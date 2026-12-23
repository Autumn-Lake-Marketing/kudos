# Autumn Lake Design System: DESIGN.md

> **Approved v1 (Dec 20, 2026).** Source of truth for Autumn Lake Healthcare marketing UI builds. Wire each repo's `AGENTS.md` / `CLAUDE.md` to this file using the pointer at the end.
>
> Who it is for: every coding agent (T3 Code, Claude, Codex, Cursor) that builds or restyles an Autumn Lake Healthcare marketing tool.
> Where it comes from: the corporate brand kit (`/workspace/brand-kit-for-link-shortener/BRAND.md`, based on the June 12, 2026 draft brand guide), LakeLink's "Aurora Glass" styling (`link-shortener-app/src/app/globals.css` and `src/components/ui/`), Accounts Management's UI conventions, and Avi's tab-title rule (Dec 9, 2026).

---

## 1. Principles

1. **Premium, calm, company-grade.** Internal tools should feel like one family: warm neutrals, one confident accent, generous spacing, crisp type. Avoid generic AI defaults such as plain white backgrounds, Inter/Geist, indigo or slate-blue accents, and ad-hoc buttons.
2. **Tokens, not raw colors.** Every color, radius, shadow and font comes from the tokens in section 3. Never use raw Tailwind palette classes (`slate-*`, `sky-*`, `indigo-*`, `purple-*`) or one-off hex values in components.
3. **Reuse before inventing.** Build on the shared base components (section 7). Don't hand-roll a new button, dialog, table or toast when a base component exists.
4. **Fast and accessible.** Meet WCAG AA for text, keep a visible focus ring, respect reduced motion, and add animation libraries only where section 8 allows.
5. **Light theme by default.** Internal tools are light. Add dark mode only when the app already has it (Kudos, Dropbox Rebuild) or Avi asks for it.

---

## 2. Brand foundation

### 2.1 Corporate colors (official)

| Token | Name | HEX | Role |
|---|---|---|---|
| `--brand-orange` | Autumn Orange | `#F47734` | The tree and tagline color. Primary button fills, accents, highlights, chart series 1. **Never use it as text on light surfaces** (about 2.4:1). |
| `--brand-maroon` | Autumn Maroon | `#7D131E` | The name color. Brand accents, secondary chart series, deep gradients. Fine as text (about 9:1 on white). |
| `--brand-sand` | Sand | `#F0EFE5` | The warm page canvas, used instead of stark white. |
| `--brand-taupe` | Taupe | `#D9CCBE` | Soft supporting neutral and decorative fills. Too light for control borders. |

Notes from the brand kit:
- Use `#F47734` on screen. Some template art uses off-spec oranges (`#F36329`, `#F25D22`). Don't copy those into UI.
- Logo files carry slightly different maroons (`#7C141D` in two-color lockups). Leave shipped logo files alone, and use the guide value `#7D131E` for UI.
- Light logo variants are `#F4F4EB`, not pure white.

### 2.2 Derived and neutral colors (from LakeLink)

| Token | HEX | Use |
|---|---|---|
| `--orange-deep` | `#AA5324` | Links, orange-colored text, focus rings (4.5:1 or better on light surfaces) |
| `--ink` | `#1B1F24` | Body text and headings, and the label color on orange buttons |
| `--ink-muted` | `#5E5247` | Secondary text, descriptions, table headers |
| `--input-border` | `#8A7968` | Borders of inputs and controls (meets the 3:1 non-text minimum) |
| `--surface` | `#FFFFFF` / `#FFFDFA` | Cards, panels, inputs |
| `--surface-subtle` | `#FBF7F1` | Inner tiles, table header rows, wells |
| `--line` | `rgba(94, 82, 71, 0.13)` | Hairline borders and dividers |
| `--hover` | `rgba(244, 119, 52, 0.09)` | Row and item hover wash |

### 2.3 Semantic status colors

| Status | Text / icon | Soft background | Border |
|---|---|---|---|
| Success / approved / active | `#2F6B3A` | `#E8F3EA` | `#BFDCC5` |
| Warning / pending | `#8A5A12` | `#FDF3DC` | `#EBD49A` |
| Danger / error / rejected | `#A3261B` | `#FBE9E5` | `#E9BDB6` |
| Info / in progress | `#3F5570` | `#EAF0F6` | `#C5D3E1` |
| Neutral / done / archived | `#5E5247` | `#F3F1ED` | `#E0DCD5` |

Status always pairs color with a word or icon, never color alone.

### 2.4 Typography

- **Typeface:** **Figtree** (Google Fonts, SIL OFL 1.1). It stands in for Proxima Nova, the brand typeface, which we can't license for web embedding. Load it self-hosted with `next/font` (as LakeLink does) or `@fontsource-variable/figtree`, never from a runtime Google Fonts `<link>`.
- **Fallback stack:** `Figtree, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif`
- **Monospace** (code, tokens, IDs): `ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`
- Weights in use: 400 body, 500–600 labels and table cells, 700 headings, 800 page titles and buttons.
- Don't use Inter, Geist, DM Sans, Manrope, Nunito Sans or system-ui as the main font in new work. Brand Standards currently uses DM Sans, which is a known older substitute.

| Style | Size / line height | Weight | Notes |
|---|---|---|---|
| Display (home hero, big KPI) | 30–34px / 1.1 | 800 | `letter-spacing: -0.025em`; `tabular-nums` for KPIs |
| Page title (h1) | 22–26px / 1.15 | 800 | `-0.02em` |
| Section / card title (h2) | 16px / 1.25 | 800 | `-0.01em` |
| Subsection (h3) | 15px / 1.3 | 700 | |
| Body | 15px / 1.5 | 400 | Default for internal tools |
| Secondary / table cell | 13–13.5px / 1.45 | 500 | |
| Caption / meta | 12–12.5px / 1.4 | 500 | `--ink-muted` |
| Eyebrow / section label | 11.5px | 800 | UPPERCASE, `letter-spacing: 0.08em`, `--ink-muted` |

Numbers in tables, money and counts always use `tabular-nums`.

### 2.5 Logos

- Use unmodified official corporate files only (LakeLink keeps copies in `public/brand/`; the full kit is in `/workspace/brand-kit-for-link-shortener/logos/`).
- Light background: two-color horizontal or stacked lockup. Dark background: the Light (`#F4F4EB`) variant.
- Favicon / app icon: the tree icon (`corporate-icon-orange.svg`). Avi wants creative custom icons per app, and none becomes official until he approves it.
- Tagline "Keep good going." is vector art. Never retype it in a script font.
- Never stretch, recolor, add effects to, or crop into a logo. Keep clear space around it.

---

## 3. Tokens to paste (Tailwind v4 `@theme`)

Default Autumn Lake theme. Apps with an approved accent exception (section 6) change only the `accent*` tokens.

```css
@import "tailwindcss";
@import "tw-animate-css";

:root {
  /* Brand */
  --brand-orange: #f47734;
  --brand-maroon: #7d131e;
  --brand-sand: #f0efe5;
  --brand-taupe: #d9ccbe;
  --orange-deep: #aa5324;

  /* Accent (override only under an approved App-Specific Accent Exception) */
  --accent: var(--brand-orange);
  --accent-text: var(--orange-deep);
  --accent-on: var(--ink);          /* label on an accent fill: dark ink, never white on orange */
  --accent-soft: rgba(244, 119, 52, 0.09);

  /* Neutrals */
  --canvas: var(--brand-sand);
  --surface: #fffdfa;
  --surface-subtle: #fbf7f1;
  --ink: #1b1f24;
  --ink-muted: #5e5247;
  --line: rgba(94, 82, 71, 0.13);
  --input-border: #8a7968;

  /* Status */
  --success: #2f6b3a;
  --warning: #8a5a12;
  --danger: #a3261b;
  --info: #3f5570;

  /* Shape */
  --radius: 12px;
  color-scheme: light;
}

@theme inline {
  --font-sans: var(--font-figtree), ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  --font-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;

  --color-background: var(--canvas);
  --color-foreground: var(--ink);
  --color-card: var(--surface);
  --color-popover: #fffdf9;
  --color-primary: var(--accent);
  --color-primary-foreground: var(--accent-on);
  --color-muted: var(--surface-subtle);
  --color-muted-foreground: var(--ink-muted);
  --color-accent: var(--accent-soft);
  --color-border: var(--line);
  --color-input: var(--input-border);
  --color-ring: var(--accent-text);
  --color-link: var(--accent-text);
  --color-destructive: var(--danger);
  --color-success: var(--success);
  --color-warning: var(--warning);

  --radius-sm: 6px;
  --radius-md: 9px;
  --radius-lg: 12px;
  --radius-xl: 16px;
  --radius-2xl: 20px;
  --radius-3xl: 24px;

  --shadow-card: 0 1px 2px rgba(91, 40, 20, 0.05), 0 12px 32px -16px rgba(125, 19, 30, 0.18);
  --shadow-raised: 0 2px 6px rgba(91, 40, 20, 0.06), 0 20px 44px -18px rgba(125, 19, 30, 0.24);
  --shadow-float: 0 4px 10px rgba(91, 40, 20, 0.08), 0 32px 72px -24px rgba(125, 19, 30, 0.36);
}
```

**LakeLink's glass look is optional.** LakeLink layers frosted translucent panels over a soft peach aurora. That is LakeLink's own theme on top of these tokens. Other internal tools use the solid warm surfaces above unless Avi asks for the glass treatment. If you do use glass, follow LakeLink: no backdrop blur on content cards, blur only on floating chrome, and solid fallbacks for `prefers-reduced-transparency`.

---

## 4. Layout and surfaces

- **Page canvas:** Sand `#F0EFE5` (or a very soft warm gradient built from Sand). Never stark `#FFFFFF` or cool gray (`#F8FAFC`, `#F6F7F9`) as the page background.
- **App shell:** left sidebar on desktop that collapses to icons on narrow screens and becomes a bottom tab bar on phones; a top bar with search (Ctrl/Cmd+K where search exists) and **one** primary action.
- **Content width:** data-heavy pages can go full width. Forms and reading pages cap around 720–960px.
- **Spacing scale:** 4px base. Common steps: 4, 8, 12, 16, 20/22 (card padding), 24, 32 (between sections). Phone gutter 16px.
- **Cards:** `--surface`, 1px `--line` border (or a soft white hairline on tinted backgrounds), radius **20px** for large panels and **16px** for smaller cards, `shadow-card`. Card header: optional 34px rounded icon badge (radius 11px), 16px/800 title, 12.5px muted description, optional "View all →" link on the right.
- **Inner tiles** (stat tiles, list rows inside a card): `--surface-subtle`, radius 12–16px, hairline border.
- **Dividers:** hairlines in `--line`, never heavy gray rules.

## 5. Components

### Buttons
- Radius 12px (11px small, 14px large). Height 40px default, 34px small, 48px large. Label 14px, weight 700. Icons 16px.
- **Primary:** accent fill (Autumn Orange by default; LakeLink uses a subtle orange gradient), **dark ink label**. Never white or Sand text on orange.
- **Secondary / outline:** light surface, hairline border, ink label.
- **Ghost:** no border, hover wash `--accent-soft`. Used for Cancel and row actions.
- **Destructive:** outline style with danger text for the first click. A solid danger fill is only for the final confirm.
- **Link button:** `--accent-text`, underline on hover.
- One primary button per region. A pending submit disables itself and shows a pending label.

### Forms
- Inputs, selects and textareas: height about 42px, radius 12px, 1px `--input-border`, surface background, 15px text, placeholder about `#76685C`.
- Focus: border turns `--accent-text`, plus a 2px focus ring in `--accent-text` and a soft 4px accent halo.
- Every field has a visible label. Hints and errors sit under the field. An error sets `aria-invalid` and is described by the error text. Never rely on placeholder text as the label.
- Checkboxes and radios use `accent-color: var(--accent)`.

### Tables
- Header row: `--surface-subtle` or transparent, 12px, weight 700, `--ink-muted`. Uppercase only for short labels.
- Rows: hairline top border, 13–13.5px cells, weight 500–600 for the main column, hover wash `--hover`. Row padding about 8–12px vertical.
- Numbers right-aligned with `tabular-nums`. Status shown as a pill.
- On phones, switch wide tables to stacked cards or allow horizontal scroll inside the card. The page itself never scrolls sideways.

### Badges and status pills
- Pill shape, height 24px, 12px text, weight 600–700, soft background with matching text and border from section 2.3.

### Tabs and segmented controls
- Track: `--surface-subtle` (LakeLink uses a muted wash), radius 13px, 4px padding.
- Active tab: light raised pill, radius 10px, ink text, soft shadow. Inactive: muted text.

### Dialogs, sheets and drawers
- Dialog: radius 24px, 24px padding, `shadow-float`, overlay `rgba(42, 22, 16, 0.3)` with a light blur. Title 18px/800. Close button top right.
- Side sheets / drawers: same surface and shadow. Use the Base UI drawer on touch layouts (section 7).

### Toasts
- Sonner, bottom right (or bottom center on phones), radius 16px, surface background, short message, optional Undo action.

### Empty states
- Never show a blank table or a blank page. Use one dashed-border panel (radius 16px, dashed accent border at about 30%), an optional icon in a light rounded badge, **one plain sentence**, and **at most one action**.

### Loading
- Use skeletons that match the layout for page loads, and inline spinners only inside buttons.

### Focus, motion and accessibility
- `:focus-visible` is always visible: 2px `--accent-text` outline, 2px offset.
- Motion is short (120–200ms) and mostly fades. Honor `prefers-reduced-motion: reduce` by turning off movement.
- Text meets WCAG AA (4.5:1, or 3:1 for large text). Control borders meet 3:1.

### Browser tab titles (Avi's rule, Dec 9, 2026)
- Every internal and Vercel app: **`App – Page`** (en dash with spaces), for example `Kudos – Give Kudos`.
- The **home page shows the app name alone**, for example `Kudos`.
- In Next.js, set `title: { default: "App", template: "App – %s" }` in the root layout and give each page its own `title`.

---

## 6. App-Specific Accent Exception

Some apps may intentionally keep their own accent palette, for example **Kudos purple `#5B45C9`**, if Avi decides to keep it. An exception changes **only the accent**, never the structure.

An excepted app still uses:
- Figtree and the type scale (section 2.4)
- Sand canvas, warm surfaces, hairlines, radii, shadows and spacing (sections 3–4)
- The same component structure and states for buttons, forms, tables, tabs, dialogs, toasts and empty states (section 5)
- The shared status colors (section 2.3), unless a status color would clash with the accent
- The tab-title rule and the approved library stack (section 7)

How to apply it: override only `--accent`, `--accent-text` (a darker, AA-safe version of the accent for links and focus), `--accent-on` (label color on the accent fill) and `--accent-soft` in that app's `globals.css`. Record the exception in the app's `AGENTS.md` / `CLAUDE.md` as one line: `Accent exception: <color + hex>, approved by Avi on <date>.`

Until Avi approves an exception, new work uses the default Autumn Orange accent. Existing off-brand palettes (see Appendix A) are candidates to migrate, not approved exceptions.

---

## 7. Approved UI library stack

### Fundamentals (default for every app)
| Library | Use |
|---|---|
| **Tailwind CSS v4** with tokens in `@theme` | Styling. Tokens only, no raw palette classes. |
| **shadcn-style components on Radix** (`radix-ui` or `@radix-ui/react-*`) | Base components in `components/ui/`: button, input, dialog, dropdown, popover, tabs, tooltip, sheet, and so on. LakeLink and Dropbox Rebuild already work this way. Restyle them to these tokens. |
| **`lucide-react`** | The only icon set. Default 16px in buttons and 18–20px in headers. Don't mix icon sets or paste random inline SVGs for standard icons. |
| `class-variance-authority`, `clsx`, `tailwind-merge` | Component variants and class merging |
| `tw-animate-css` | Short CSS enter/exit animations for Radix components |

### Features (add when the app needs them)
| Library | Use | Status in our repos |
|---|---|---|
| **`sonner`** | Stacked toast notifications | Already in LakeLink and Dropbox Rebuild |
| **`cmdk`** | Ctrl/Cmd+K command palette and search | Already in LakeLink and Dropbox Rebuild |
| **Base UI drawer** (`@base-ui/react`, Drawer) | Touch-friendly drawers and bottom sheets. Use it **instead of `vaul`**. Install `@base-ui/react`; the old `@base-ui-components/react` name is deprecated. Use only the drawer from Base UI and keep everything else on Radix. |
| **NumberFlow** (`@number-flow/react`) | Optional. Rolling number animation for dashboard KPIs, such as Kudos points and Savings net savings, on page load and when values change. About 6 KB gzipped. Respect reduced motion (it does this by default). |
| **Animate UI** (copy-in components built on `motion`) | Optional and light. Subtle motion on tabs, switches and dialogs. `motion` adds about 40 KB gzipped with `LazyMotion` or about 59 KB gzipped with full `motion`. Import from `motion/react` and prefer `LazyMotion`. Use it only where the motion helps, and keep CSS transitions as the default. |

### Charts and drag and drop (already in use)
- `recharts` for charts (LakeLink). Series order: Autumn Orange, Autumn Maroon, `#8A7968`, `#2F6B3A`, Taupe.
- `@dnd-kit/*` for drag and drop (Kudos, Forms Builder).
- `react-day-picker` for calendars (LakeLink).

### Flair (showcase only)
- Magic UI or Aceternity-style effects are **reserved for public or showcase sites such as Brand Standards**, with **1–2 subtle touches at most** per site.
- Keep flair **out of everyday internal tools**, which should stay fast, calm and consistent.

### Avoid
- **`vaul`**: effectively unmaintained, though models still suggest it. Use the Base UI drawer.
- **Mixing component libraries** (for example Radix plus MUI, Mantine, Chakra or HeroUI, or Radix plus Base UI beyond the drawer).
- **Random 21st.dev copy-pastes** and shadcn / 21st.dev MCP browsing for one-off components, because quality and style vary.
- **Heavy libraries that require attribution** (Skipper, React Bits, Bencho).
- Adding `motion` / `framer-motion` for effects that CSS transitions already handle.

---

## 8. Motion budget

- Default: CSS transitions of 120–200ms on color, shadow and opacity.
- NumberFlow is allowed on KPI numbers. Animate UI / `motion` is allowed for small state transitions. Neither loads on pages that don't use it (keep them in client components that need them).
- No looping background animation in internal tools, apart from an approved theme like LakeLink's slow aurora drift.
- Everything respects `prefers-reduced-motion`.

---

## 9. Before calling UI work done

- [ ] Colors, radii, shadows and fonts come from tokens. No raw Tailwind palette classes.
- [ ] Figtree is loaded and applied.
- [ ] Primary button label is dark ink on orange (or the approved exception's label color).
- [ ] Empty, loading and error states exist for every list and page.
- [ ] Focus rings are visible, and keyboard navigation works in dialogs, menus and tabs.
- [ ] Tab title reads `App – Page`, and the home page reads `App`.
- [ ] Reduced motion is respected.
- [ ] Screenshots of the changed pages are checked visually. Avi likes to look at UI himself.

---

## 10. How to wire into a repo (only after Avi approves)

Add these lines to the repo's `AGENTS.md` / `CLAUDE.md`:

```md
## Design system
Follow the shared Autumn Lake design system: /workspace/autumn-lake-design-system/DESIGN.md (tokens, Figtree, components, tab titles "App – Page", approved UI libraries).
Use its tokens and base components; do not introduce new palettes, fonts, or UI libraries. Accent exceptions must be recorded here as approved by Avi.
```

(If repos are built somewhere other than this box, copy `DESIGN.md` into the repo as `docs/DESIGN.md` and point to that path instead.)

---

## Appendix A: Where each app stands today (audit, Dec 20, 2026)

| App (folder) | Brand colors | Font | Base components | Notes |
|---|---|---|---|---|
| LakeLink (`link-shortener-app`) | Full brand palette plus Orange Deep | Figtree | shadcn on Radix (14 files in `components/ui`), `lucide-react`, `sonner`, `cmdk` | Reference implementation. Aurora Glass theme. |
| Brand Standards (`brand-standards-site`) | Full brand palette | DM Sans | Hand-built | Showcase site, candidate for 1–2 flair touches |
| Marketing Portal (`marketing-portal-app`) | Orange `#F47734`, maroon `#7C141D` | Figtree | Hand-built, no icon library | Close to brand |
| Internal DAM (`ALMDAM`) | Warm neutrals, amber accent `#B45309`; brand logos in header | Manrope (Figtree only in brand templates) | Hand-built, `lucide-react` | |
| Forms Builder (`forms-builder-repo`) | Warm neutrals, terracotta `#B5562B` | Geist (Figtree offered as a form theme font) | Radix (`radix-ui`) plus hand-built, `lucide-react` | |
| Kudos (`kudos-app`) | Purple `#5B45C9` (dark `#9085E9`), light and dark | System UI stack | Hand-built, no icon library | Possible accent exception |
| Accounts Management, incl. merged Savings (`accounts-management`) | Slate / sky `#0369A1` | System UI stack | Hand-built `components/ui` (17 files), inline SVG icons | Has written UI conventions in `CLAUDE.md` |
| Savings Tracker standalone (`savings-tracker`) | Default gray `#F6F7F9` | Geist | None | Being folded into Accounts Management |
| Dropbox Rebuild (`dropbox-rebuild/apps/web`) | Cool gray, indigo | Geist | shadcn on Radix (22 files), `lucide-react`, `sonner`, `cmdk` | Good component base, off-brand skin |
| Comment Reply (`agorapulse-comment-reply`) | Blue `#1F7AE0` | Nunito Sans | Hand-built | |
| Isaiah Monday Overview (`isaiah-monday-overview`) | Own warm palette, orange `#C0522A`, maroon `#6E2433` | Arial | Hand-built | Brand logo in `public/brand` |
| Invoice Approval (`invoice-approval-repo`) | Neutral, light and dark | Geist | None | |
| Approval Portal (`approval-portal`) | Neutral gray | Geist | Hand-built | |

No repo has `motion`, `framer-motion`, NumberFlow, `vaul` or Base UI installed. No repo's `AGENTS.md` / `CLAUDE.md` points to a shared design file. The corporate kit exists only as `/workspace/brand-kit-for-link-shortener/BRAND.md`.
