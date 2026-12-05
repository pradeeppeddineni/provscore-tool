---
license: apache-2.0
language:
- en
pretty_name: Labelled GitHub pull request identifiers for AI-involvement scoring
size_categories:
- 100K<n<1M
task_categories:
- tabular-classification
tags:
- github
- pull-requests
- ai-detection
- software-engineering
---

# Dataset Card: labelled GitHub pull request identifiers (AI-assisted vs human)

This dataset lists the public pull requests (PRs) that the provscore scorecard was trained and tested on, as
**identifiers only**: no PR text, no logins and no names. It is in `data/labelled_prs.csv.gz` in the repository.

## Dataset Details

- **Curated by:** Pradeep Peddineni
- **License:** Apache-2.0
- **Rows:** 131,222 PRs from 42,593 public repositories, one row per PR. 129,772 are recent PRs, mostly created
  between 2025-06-01 and 2026-10-21. The other 1,450, from 2020 and 2021, are a pre-ChatGPT reference set.
- **Language(s):** mostly English PR descriptions (not included; re-fetch by identifier).

## Dataset Structure

One row per PR, CSV with a header:

| Column | Meaning |
|---|---|
| `repo` | `owner/name` of the public repository |
| `number` | PR number in that repository |
| `author_hash` | salted, truncated SHA-256 of the author's login (16 hex characters); empty for the 2020-2021 reference set |
| `label` | `ai`, `human`, `weak_human` (hedged "mostly no AI" answer; not used for training or testing), `human_2020_21` |
| `label_source` | `trace`, `declared_yes`, `declared_no`, `declared_no_weak`, `pre_2022_reference` |

Counts: 119,949 `ai`, 6,579 `human`, 3,244 `weak_human`, 1,450 `human_2020_21`. By source: 87,857 `trace`, 32,092
`declared_yes`, 6,579 `declared_no`, 3,244 `declared_no_weak`, 1,450 `pre_2022_reference`. There are 46,497 distinct
author hashes.

`author_hash` lets you keep each author's PRs together, for example in author-disjoint splits. The file itself names
no one, and the salt is not published. But `repo` plus `number` can be looked up on GitHub, and a public PR shows its
author. Some authors appear under more than one hash.

## Uses

### Direct Use

Re-fetching the PRs from GitHub to train or evaluate aggregate AI-involvement estimators, and studying AI
disclosure in PR templates.

### Out-of-Scope Use

Identifying, profiling or contacting individual contributors; judging individual PRs; ranking repositories as
offenders.

## Dataset Creation

### Source Data

Public GitHub PRs found through the GitHub search API by PR-template phrases about AI use. The reference set
comes from public 2020-2021 GitHub event data.

### Labels

- **`ai`**: the PR body has a tool trace (for example a "Generated with Claude Code" footer, or a
  Co-authored-by line naming an agent; quoted template examples are ignored), or the author ticked or wrote a
  "yes, AI was used" answer.
- **`human`**: only a clear "no AI" answer.
- **`weak_human`**: a hedged answer (for example "most of it was written by me").
- PRs with unanswered templates, conflicting answers, or a bot author are not included.

Labels are self-reports and can be wrong. Label quality checks are described in the accompanying paper (Peddineni, 2026), under
review.

### Personal and Sensitive Information

The file itself names no one: no PR text, logins, names or e-mail addresses are included. Each PR's author can still
be seen on GitHub by looking up `repo` plus `number`. PR bodies are not copied, so a PR deleted upstream
stays deleted. Repository names are public identifiers, and for personal repositories they contain the owner's
account name.

## Bias, Risks, and Limitations

- Labels are self-reports. Some "no AI" answers are false, and light AI help may leave no mark.
- Strong class imbalance: 91.4% of all rows are `ai` (94.8% of the `ai` and `human` rows).
- Only projects whose PR templates ask about AI use are included.
- AI tools change fast, and the data stops in October 2026.

## Dataset Card Authors

Pradeep Peddineni
