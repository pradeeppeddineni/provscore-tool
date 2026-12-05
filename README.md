# provscore

**An explainable score for how likely it is that a GitHub pull request was made with AI help.
Built for counting across many PRs. Not for judging any single PR or person.**

You give it a PR link. It gives back a score from 0 to 100, a band (strong, weak or none), and the points that
each signal added or took away. It also comes with a GitHub Action and a small web demo.

> **Please read first.** On projects it had never seen, the tool's strong band finds only about a quarter of
> AI-assisted PRs, and it still flags some human ones (numbers below). That is fine for estimating a share
> across hundreds of PRs, with error correction. It is **not** fine for accusing, rejecting or punishing anyone.

## Install

```bash
pip install "git+https://github.com/pradeeppeddineni/provscore-tool"
```

Python 3.10 or newer. It needs only `numpy`, `pyyaml` and `requests`. No GPU, no language model.

Node.js 20 or newer can run the same scorer with no Python. The Node.js version is in [`npm/`](npm/README.md):

```bash
cd npm && npm ci && npm run build
node dist/cli.js https://github.com/OWNER/REPO/pull/123
```

It is a TypeScript port that reads the same rule and model files. Golden tests check that it gives the same
scores as the Python package.

## Score one PR

```bash
provscore score https://github.com/OWNER/REPO/pull/123
```

Example output (shortened):

```
  OWNER/REPO#123   (MERGED, opened 2026-09-17)
  Score: 80.4 / 100   Band: Weak signal  (strong >= 91.9, weak >= 65.7)

  Top signals (raw points before calibration):
     +41.1  ++++++++++++++     Commit message body lines (average)  [22 lines per commit]
     +29.7  ++++++++++         Description length  [2,489 characters]
     -15.4  -----              Has a "Root cause", "Problem" or "Changes" style heading  [yes]
     -13.8  -----              Comments and reviews by other people (not bots)  [2]
  Points are raw log-odds before calibration: +20 raw points doubles the odds of AI help. The 0 to 100 score comes from an isotonic calibration of the total, so the points do not add up to the score.
```

- `--json` prints everything, including all signals.
- Without a token it uses GitHub's public API (about 60 requests per hour per address). One PR needs up to 5 API
  requests (usually 4 or 5), not counting the `.patch` file, which comes from GitHub's public patch server and does not count against that limit.
- If the environment variable `GITHUB_TOKEN` is set, it uses that instead: 2 API requests per PR (one GraphQL query
  and the `.patch` file).
  The token is never printed or stored. Use `--no-token` to ignore it.

## Estimate a share across many PRs

Save your scores as a CSV with columns `score,repo`, then:

```bash
provscore aggregate scores.csv --band strong
```

This turns the share of flagged PRs into an **error-corrected AI share** with a 95% interval. It uses the
standard correction for an imperfect test (Rogan and Gladen, 1978): `(flagged share - FPR) / (TPR - FPR)`.
The interval includes both the sampling noise (resampling repositories) and the uncertainty in TPR and FPR
(bootstrap replicates of the held-out test that ship with the model).

## GitHub Action

Add `.github/workflows/provscore.yml`:

```yaml
name: provscore
on:
  pull_request:
    types: [opened, synchronize, reopened, edited]
permissions:
  contents: read
  pull-requests: write
jobs:
  score:
    runs-on: ubuntu-latest
    steps:
      - uses: pradeeppeddineni/provscore-tool@v0.1.2
```

It posts **one** comment on the PR and updates that same comment on every new push. The comment shows the
score, the band, the top five reasons and the held-out error rates, plus a note that the score estimates
aggregate use and must not be used to judge anyone. The result also goes to the job summary.

On purpose, the Action **never fails a check, never adds a label and never blocks a merge.**

PRs from forks get a read-only token under `pull_request`, so the comment cannot be posted (the job summary
still works). If you want comments on fork PRs, use `pull_request_target` instead. This is safe here because
the Action never checks out or runs the PR's code; it only reads PR data through the API.

## How the score works

1. **Read public data** about the PR: title and description, the commits in the PR's `.patch` file, the
   commit and comment timeline, and the author's account age. Logins are used only in memory, to tell the
   author's own comments from other people's.
2. **Remove the answer.** AI disclosure sections, checkboxes, tool names, trailers and "Generated with"
   footers are deleted before any text signal is measured. So text signals measure writing style only.
   (Explicit evidence such as a tool footer or the author's own "AI used: yes/no" answer is shown separately
   and never changes the score.)
3. **Bin and add points.** Each signal value falls into a bin. Each bin has points learned from labelled PRs
   (weight of evidence combined by a ridge logistic regression). Points are raw log-odds before calibration:
   **+20 raw points doubles the odds** of AI help.
4. **Calibrate.** The total goes through an isotonic calibration curve to give a score from 0 to 100, so the points
   do not add up to the score.
5. **Band.** *Strong* starts at the score above which only 1% of human training PRs fell; *weak* at 5%.

Every threshold, bin edge and point value is in plain YAML under `src/provscore/data/`.

### Model

The shipped model, `live` (`live-v1-e8761bed3a51`, 80 signals), uses only signals that can be read from a
single PR link. Two signal groups from the training data are left out: author-activity signals (they need data
beyond the PR) and branch/edit signals (in the training data they were collected for only about 5% of
AI-labelled and 15% of human-labelled PRs, so "was this collected?" could stand in for the label).

## How well it works

Training data: 125,843 public PRs created between 2025-06-01 and 2026-10-21 (119,271 labelled AI from tool
traces or the author's own "yes" answer; 6,572 labelled human from a clear "no AI" answer).
Test: leave one **organization** out at a time (74 mixed repositories in 42 organizations; the test authors are
also removed from training), so every number below is on projects the model never saw.

| Measure | Value (95% interval) |
|---|---|
| AUROC | 0.870 (0.789 to 0.932) |
| Balanced accuracy | 0.764 (0.686 to 0.834) |
| Strong band: share of AI PRs found (TPR) | 0.243 (0.140 to 0.347) |
| Strong band: share of human PRs flagged (FPR) | 0.0036 (0.001 to 0.010) |
| Weak band: TPR / FPR | 0.504 / 0.034 |

95% intervals are cluster-bootstrap intervals over the 42 held-out organizations.

These are the numbers to keep in mind before trusting any single score.

**Consistency checks.** The live tool computes the same text signals as the training data on 2,000 stored
PRs (0 mismatches). On 60 labelled PRs fetched again from GitHub, the band matched the training-data band for
all 60, and the score moved by 0.10 points on average (largest change 2.7, from PRs edited after collection).
Scoring without a token (REST) gave the same score as with a token (GraphQL) for all 8 PRs tested.

## What it cannot do

- **Judge one PR or person.** See the error rates above.
- **Handle every kind of PR.** It was trained on PRs by people in projects that ask about AI in their PR
  template. Bot-authored PRs are out of scope (the output says so).
- **Stay accurate forever.** AI tools change fast. The training data ends in October 2026.
- **Avoid confounds.** Strong signals such as description length, being the repository owner, or commit
  habits also reflect who people are and how their projects work. Error rates may differ across groups,
  for example for non-native English writers.
- **Read private PRs** without a token that has access.

## Related tools

- [chaoss/disclosure](https://github.com/chaoss/disclosure) finds *explicit* AI disclosures (trailers, bot
  e-mails, checkboxes). provscore is for the many PRs that have no explicit mark, and it shows explicit marks
  separately.
- Code detectors such as DroidDetect and text detectors such as Binoculars score code or prose with a neural
  model. provscore uses no neural model and explains every point.

## Data

[`data/labelled_prs.csv.gz`](data/) lists the labelled training and test PRs as public identifiers only:
`repo`, `number`, `author_hash` (a salted, truncated SHA-256 hash of the author, so PRs by the same person can
be grouped), `label` and `label_source`. The file itself names no one: it contains no PR text, logins or names. But
`repo` plus `number` can be looked up on GitHub, where a public PR shows its author. PRs deleted upstream stay deleted. See
[DATASET_CARD.md](DATASET_CARD.md).

## Privacy

The Python and Node.js packages contain no PR text and no contributor names or IDs: only bin edges, points
and calibration values. The tool does not store anything it fetches.

## License

Apache-2.0. See `LICENSE` and `NOTICE`.

## Citation

If you use provscore, please cite it using [CITATION.cff](CITATION.cff).
