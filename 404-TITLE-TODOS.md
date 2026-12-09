# Kudos: the 404 tab title: progress

Branch `feat/kudos-404-title` off `origin/feat/kudos-phase1` @ `dc328c5` (worktree
`/workspace/kudos-app-feat-kudos-404-title-wt`). ONE small PR into `feat/kudos-phase1`, never
`main`. No migrations, deploys, live database or Slack calls; `vercel.json`
`git.deploymentEnabled["feat/kudos-404-title"] = false` like every other feature branch. One self-review
pass, no review stack (Avi: skip it for title work). Ticked after every step.

The bug: `src/app/not-found.tsx` rendered Next's built-in 404 view (imported from `next/dist/…`),
which puts its own `<title>404: This page could not be found.</title>` in the page next to ours, so
every 404 had two titles and browsers showed Next's. Before (`next build` + `next start`):
`/does-not-exist` and `/admin/does-not-exist` both answer 404 with `<title>Kudos – Page not found</title>`
and `<title>404: This page could not be found.</title>`.

## Steps
- [x] 1. Our own not-found view (the "Admins only" card: heading, one line, a link home) + its `metadata` title; no `next/dist` import; this checklist; `vercel.json` entry. No admin-segment `not-found.tsx`: it isn't needed for the title (Next titles a 404 from every layout on the path plus the deepest `not-found` export, so a `notFound()` inside an admin page already gets the admin template) and it can't reach an unknown `/admin/…` URL (tried: Next serves those from the root `/_not-found`, outside the admin layout), so it would only change how an admin 404 looks. Checked after `next build` + `next start`: `/does-not-exist` and `/admin/does-not-exist` → 404, one `<title>Kudos – Page not found</title>`, our heading. Checked in `next dev` demo mode as the fake super admin: `/admin/prizes/no-such-prize` → 404, one `<title>Kudos – Admin · Page not found</title>`; `/challenges/no-such-challenge` → 404, one `<title>Kudos – Page not found</title>`
- [x] 2. Tests: `test/next-internals.test.ts` (3: walks the repo's code outside `node_modules` / `.next`; no file imports from `next/dist`, in any form; the check itself catches import / export from / `import()` / `require()` / `vi.mock()`). `test/tab-titles.test.ts` no longer imports Next's internal `resolveTitle()`: a small copy of Next's title rule, and the real resolver is checked on the built app below; the 404 test now wants our own view (metadata `{ title: "Page not found" }` → "Kudos – Page not found" and "Kudos – Admin · Page not found"; the rendered view has no `<title>`, has the heading and the link home) instead of Next's; a new check: any `not-found.tsx` titles itself and never renders a `<title>` (2 new, 1 changed). `test/built-app-404.test.ts` (2, `npm run test:built`, skipped by `npm test`; CI runs it after `npm run build`): `next start` with a clean environment, `/does-not-exist` and `/admin/does-not-exist` → 404, exactly one `<title>`, "Kudos – Page not found", our heading, not Next's text. Mutation-checked: the old built-in view fails all three files (the built app shows the second title); our view with a stray `<title>` fails both 404 checks. `CLAUDE.md` and README lines
- [ ] 3. lint + typecheck + test + build locally; push; ONE PR into `feat/kudos-phase1`; CI green
- [ ] 4. One self-review of the diff; fix anything found; report the PR, head sha and the 404 titles
