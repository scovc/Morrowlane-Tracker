# Morrowlane Performance Monitor

A static dashboard for Morrowlane senior leadership. It holds no figures: every number is read live
from the Morrowlane Google Sheet each time the page loads, when **Refresh data** is pressed, and every
10 minutes while the page is open.

## How it reads the Sheet

The browser requests each tab from Google's public read-only endpoint
(`docs.google.com/spreadsheets/d/<id>/gviz/tq?tqx=out:json&gid=<tab id>`). This works because the
Sheet is shared as "anyone with the link can view". No API key or sign-in is used.

- Tabs are addressed by their permanent tab id, so **renaming a tab is safe**.
- Columns are found by header name, so **adding or reordering columns is safe**.
- **Renaming a header the site uses**, or un-sharing the Sheet, makes the page show a clear error
  instead of old numbers.
- Blank cells show as "No data" and are left out of averages and totals.

Sheet id, tab ids, column names, formulas and the green/yellow/red rules are all at the top of `app.js`.

## Measures and rules

| Measure | Green | Yellow | Red | Calculation |
|---|---|---|---|---|
| Completion rate | ≥ 92% | 85% to < 92% | < 85% | Requests completed ÷ requests assigned (Coordinator Activity) |
| SLA met | ≥ 90% | 85% to < 90% | < 85% | Completed within SLA ÷ requests completed (Coordinator Activity) |
| Avg resolution time | ≤ 36 hrs | > 36 to ≤ 40 hrs | > 40 hrs | Average of coordinators (Coordinator Activity) |
| Client satisfaction | ≥ 92% | 85% to < 92% | < 85% | Average of coordinators (Coordinator Activity) |
| Repeat issue rate | ≤ 8% | > 8% to ≤ 10% | > 10% | Repeat issues ÷ requests received × 100 (Monthly Performance) |

Completed requests and site visits are shown as numbers against the 2026 goal, with no status color.
Monthly trend charts use the Monthly Performance tab.

## Hosting

Netlify, publishing the repository root as-is (no build step). Run locally with
`python3 -m http.server` and open http://localhost:8000.
