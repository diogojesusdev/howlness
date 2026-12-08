# OpenSpec test fixtures

Built in Phase 0 of [docs/OPENSPEC-PLAN.md](../../../../../docs/OPENSPEC-PLAN.md). Tests copy these folders to a temp
dir before writing to them; never write here.

| Fixture | What it is | Expected facts |
|---|---|---|
| `tdd-store/` | A store (`.openspec-store/store.yaml`, id `fixture-store`) on the custom `tdd-workflow` schema (copied from a real store) | 2 active changes, 1 archived; specs `auth` (3 reqs) and `profile` (2 reqs); 3 project skills in `.agents/skills` |
| `tdd-store/…/add-dark-mode` | Change at **Design**: clarify, proposal, specs, design | No review, no tasks; one ADDED delta in `specs/ui` (a new capability: no main spec) |
| `tdd-store/…/harden-auth` | Change **mid-Apply**: every artifact up to tasks | `tasks.md` 3/7 done (one nested sub-task); `review.md` `APPROVE_WITH_CHANGES` + `CHANGES_APPLIED: yes` (passes); delta on `auth` with one each of ADDED, MODIFIED, REMOVED, RENAMED; **`openspec validate` fails** (MODIFIED "Login" drops a scenario) |
| `tdd-store/…/archive/2026-11-30-add-profile-photo` | Archived change | tasks 2/2, verify.md |
| `default-schema/` | A plain project on the default `spec-driven` schema, not a store | 1 change `add-search-filters` (proposal, specs, design, tasks 1/2); spec `search` |
| `not-openspec/` | Mentions openspec (an `openspec.txt` file, `docs/specs/`) but has no `openspec/` folder | Must not be detected |
| `cli-2.3/` | JSON output of OpenSpec CLI 2.3.0 run in `tdd-store/` | Machine paths replaced by `<ROOT>` and `<INSTALL>` |
