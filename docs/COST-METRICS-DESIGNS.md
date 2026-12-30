# Cost metrics: designs

Two variants per screen, for [the plan](COST-METRICS.md). They are drawn on the running app with its own styles; the figures are
examples, except the sizes of howlness's own instructions, which are measured. The user picked the variants on 2026-12-30.

| Screen | Picked | Why |
|---|---|---|
| Session cost breakdown | B | Links each cost to what you asked for |
| Hint | A | Shown once at most, so it can be seen without being a nuisance |
| Workspace | B | A few sessions make up most of the spend, so the list is the answer |
| Whole app | B | Compare needs room; Overview keeps A's top half |
| howlness internals | B | Shows what each part costs and what changed since the last version |
| Review costs with AI | B | Uses the normal message box, with its model picker |

## Time periods

The user asked for periods that are easier to read and filter. This control replaces the "Last 30 days" menu in the pictures
further down, on the workspace Cost view and on every tab of the app's Cost page.

- **Day, Week, Month, Year**: the last 24 hours, 7 days, 30 days and 12 months. Month is the default. The arrows go back and forward.
- **Drag across the chart** to pick any time span, or click one bar. The total, the comparison and the list follow at once.
  **Zoom in** opens that span with finer bars; Back returns.
- **Click the dates** to type exact ones.
- **Grey marks** show the period before, and the line under the total says how much more or less it was.
- **Point at a row** to see when that session, workspace or model spent its money.
- The most expensive bar names what caused it.

![A month](images/cost-metrics/time-month.png)

**A span picked by dragging**

![A picked time span](images/cost-metrics/time-select.png)

**The last 24 hours, by hour**

![Day](images/cost-metrics/time-day.png)

**The last 12 months, on the whole app**

![Year, whole app](images/cost-metrics/time-app.png)

**Pointing at a row**

![Row pointed at](images/cost-metrics/time-hover.png)

## 1. Session cost breakdown

Opens from the session's cost, beside Session artifacts.

**A: Overview.** Total, cost per turn, what you paid for, context, one hint.

![Session, variant A](images/cost-metrics/session-a.png)

**B: Turn by turn.** Each request with its cost; the most expensive one opens with the reason.

![Session, variant B](images/cost-metrics/session-b.png)

## 2. Hint

**A: One line above the message box.**

![Hint, variant A](images/cost-metrics/hint-a.png)

**B: A mark beside the session's cost.** Click it to read the hint. Quieter, and easier to miss.

![Hint, variant B](images/cost-metrics/hint-b.png)

## 3. Workspace

**A: Dashboard.**

![Workspace, variant A](images/cost-metrics/workspace-a.png)

**B: List first.** Switches between sessions, kind of work and models.

![Workspace, variant B](images/cost-metrics/workspace-b.png)

## 4. Whole app

Opens from today's cost in the top bar.

**A: One page.** Compare is a table under the overview.

![App, variant A](images/cost-metrics/app-a.png)

**B: Three views.** Overview, Compare (shown) and howlness internals. Compare puts two setups side by side.

![App, variant B](images/cost-metrics/app-b.png)

## 5. howlness internals

**A: Charts.**

![Internals, variant A](images/cost-metrics/internals-a.png)

**B: Table.** Every part, its cost and the change since the last version.

![Internals, variant B](images/cost-metrics/internals-b.png)

## 6. Review costs with AI

**A: Dialog.** You stay on the page; it has its own period and model pickers.

![Review, variant A](images/cost-metrics/review-a.png)

**B: New session with the prompt filled in.** Nothing runs until you press Send.

![Review, variant B](images/cost-metrics/review-b.png)
