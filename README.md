# job-watch

Finds new US product, program and project manager jobs on Greenhouse, Lever and Ashby boards, within about 30 minutes of posting. Free; runs on GitHub Actions.

## How it works

| Workflow | When | What it does |
|---|---|---|
| `job-watch` | every 30 min | Checks every board in `companies.txt`, `boards.txt` and `discovered.txt`. It opens **one issue per run** listing new matching jobs, best fit first. |
| `discover-companies` | hourly | Reads LinkedIn's public past-hour PM job search and TechCrunch funding news. It finds each company's board and adds new ones to `discovered.txt`. |
| `build-company-list` | Sundays | Rebuilds `boards.txt` from the Wayback Machine and Common Crawl archives of board addresses, the Y Combinator directory, two free GitHub lists, and the S&P 500, Russell 1000 and Wikipedia company lists. Keeps only boards with open jobs. |

## Files

- `companies.txt`: your own list (`greenhouse:stripe`, `lever:onit`, `ashby:ramp`). Edit freely.
- `boards.txt`: built automatically. Don't edit it.
- `discovered.txt`: added automatically, merged into `boards.txt` each week.
- `sponsors.json`: companies that filed H-1Bs for PM-type roles, from Department of Labor data, refreshed quarterly. Used only to rank jobs higher; the job description still decides.
- `seen.json`: jobs already reported.

## Changing the filters

The title rules, the 24-hour age limit and the scoring are at the top of `check-jobs.mjs`.

## Notes

LinkedIn's guest search is unofficial and may get rate-limited or blocked. If that happens, only discovery slows down; the board checks keep working.
