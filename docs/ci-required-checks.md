# Required CI checks

Every pull request runs two jobs in `.github/workflows/ci.yml`. A PR may be merged only when both
are green on its **head commit**.

| Check | What it proves |
| --- | --- |
| `checks` | lint, typecheck, the Vitest suite (with the multi-connection Postgres tests), the production build, and the built app's 404s and signed-out redirect (`npm run test:built`) |
| `e2e` | the main flows in a real browser (Playwright, Chromium) on a throwaway local Supabase in test mode: give kudos, redeem (double submit, a resent form, two tabs), the admin overview counts, approve and mark redeemed, the rewards manager's limits, sign-in; plus the screenshot comparisons of the rewards store and the admin overview. See `.cursor/skills/verify-kudos/SKILL.md` |

## Status today: not enforceable by GitHub

GitHub can't require status checks on this repository yet. The organization
`Autumn-Lake-Marketing` is on the GitHub Free plan and `kudos` is private, so the branch protection
and rulesets APIs answer `403 Upgrade to GitHub Pro or make this repository public to enable this
feature.` (checked Dec 16, 2026). Nobody should try to change the repository settings to work around
it.

**Until then the gate is a rule, not a setting:** nobody merges a PR whose `checks` and `e2e` jobs
are not both green on its head commit. Agents follow it through CLAUDE.md rule 1 (an agent may merge
its own PR into `feat/kudos-phase1` only once CI is green on its head commit and the review stack has
passed; merging into `main` and any production deploy need Avi's OK).

## Turning it on once the plan allows it

Require **`checks`** and **`e2e`** on both **`feat/kudos-phase1`** and **`main`**.

In the browser (an org owner): Settings → Branches → Add branch protection rule (or Settings →
Rules → Rulesets → New branch ruleset):

1. Branch name pattern: `feat/kudos-phase1` (then the same again for `main`; a ruleset can target
   both at once).
2. Turn on **Require a pull request before merging**.
3. Turn on **Require status checks to pass** (and **Require branches to be up to date before
   merging**), then search for and add `checks` and `e2e`. They only appear in the search after they
   have run once on a PR.
4. Save.

Or with the API (an admin token; branch protection, one call per branch):

```bash
for branch in feat/kudos-phase1 main; do
  gh api -X PUT "repos/Autumn-Lake-Marketing/kudos/branches/$branch/protection" --input - <<'JSON'
{
  "required_status_checks": { "strict": true, "checks": [{ "context": "checks" }, { "context": "e2e" }] },
  "enforce_admins": false,
  "required_pull_request_reviews": null,
  "restrictions": null
}
JSON
done
```

Or one ruleset for both branches:

```bash
gh api -X POST repos/Autumn-Lake-Marketing/kudos/rulesets --input - <<'JSON'
{
  "name": "Required CI checks",
  "target": "branch",
  "enforcement": "active",
  "conditions": { "ref_name": { "include": ["refs/heads/feat/kudos-phase1", "refs/heads/main"], "exclude": [] } },
  "rules": [
    { "type": "pull_request", "parameters": { "required_approving_review_count": 0, "dismiss_stale_reviews_on_push": false, "require_code_owner_review": false, "require_last_push_approval": false, "required_review_thread_resolution": false } },
    { "type": "required_status_checks", "parameters": { "strict_required_status_checks_policy": true, "required_status_checks": [{ "context": "checks" }, { "context": "e2e" }] } }
  ]
}
JSON
```

Check it took: `gh api repos/Autumn-Lake-Marketing/kudos/rules/branches/feat/kudos-phase1` lists the
`required_status_checks` rule. If a job is ever renamed, update the required check names here and in
the rule the same day, or every PR waits forever for a check that no longer runs.
