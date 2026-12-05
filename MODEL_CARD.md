---
license: apache-2.0
language:
- en
library_name: provscore
pipeline_tag: tabular-classification
tags:
- github
- pull-requests
- ai-detection
- scorecard
- explainable
- software-engineering
metrics:
- roc_auc
- balanced_accuracy
---

# Model Card for provscore (AI-involvement scorecard for GitHub pull requests)

An explainable points scorecard that estimates whether a GitHub pull request (PR) was made with AI help.
It is built for **error-corrected estimates over many PRs**. It must **not** be used to judge a single PR or person.

## Model Details

### Model Description

Each signal (for example description length, share of bullet lines, commit-message body length, commit timing,
reply speed, account age) is cut into at most 5 bins. Each bin has a smoothed weight-of-evidence value; a ridge
logistic regression with class-balanced weights combines them; points are raw log-odds before calibration, scaled
so that **+20 raw points doubles the odds** of AI help; isotonic regression on out-of-fold scores then maps the total to
a score from 0 to 100, so the points do not add up to the score. The *strong*
band starts where 1% of human training PRs scored higher, the *weak* band where 5% did.

- **Developed by:** Pradeep Peddineni
- **Model type:** weight-of-evidence scorecard (binned features, ridge logistic regression, isotonic calibration). No neural network.
- **Language(s):** English PR descriptions (text signals); process signals are language-independent
- **License:** Apache-2.0
- **Version shipped:** `live` (`live-v1-e8761bed3a51`), 80 signals that can all be read from a single PR link.
  It leaves out author-activity signals (they need data beyond the PR) and branch/edit signals (collected for only
  about 5% of AI-labelled and 15% of human-labelled training PRs, so their presence could act as a label proxy).
  Used by the CLI, the GitHub Action and the demo.

### Model Sources

- **Repository:** https://github.com/pradeeppeddineni/provscore-tool
- **Demo:** https://huggingface.co/spaces/pradeeppeddineni/provscore-demo

## Uses

### Direct Use

Estimating the share of AI-assisted PRs in a set of repositories and a time period. Flag PRs at a band, then correct
the flagged share with the held-out true- and false-positive rates: `(q - FPR) / (TPR - FPR)` (Rogan and Gladen,
1978). `provscore aggregate` does this and reports an interval that includes the uncertainty in TPR and FPR.

### Downstream Use

Research on AI-contribution policies, dashboards of AI use across many projects, and studies of how disclosure
practices change over time.

### Out-of-Scope Use

- **Judging, accusing, rejecting, ranking or sanctioning any individual contributor or single PR.** The error
  rates below do not support it.
- Enforcing a project's AI policy on individual PRs, or gating merges or CI on the score.
- Employment, academic-integrity or disciplinary decisions.
- Ranking or naming repositories as offenders.
- PRs authored by bot accounts (out of the training scope).

## Bias, Risks, and Limitations

- **Misses most AI help at strict thresholds.** At the strong band the model finds about 24% of AI-assisted PRs
  in unseen organizations (see Results), so a low score does not mean "human".
- **False flags happen.** About 0.4% of human PRs in unseen organizations land in the strong band (interval up to
  1.0%). If 10% of PRs in a project were AI-made, about 12 of every 100 strong flags would be wrong.
- **Self-reported labels.** Human labels come from authors who answered "no AI" in a template. Some answers are false,
  and light AI help may leave no mark. The human class is small (6,572 PRs in 527 repositories).
- **Confounds.** Strong signals such as description length, repository ownership and commit habits reflect who people
  are and how projects work, not only AI writing. Error rates may differ across groups, for example non-native
  English writers.
- **Shift over time.** Training data ends on 2026-10-21. AI tools and their defaults change fast.
- **Selection.** Training PRs come from projects whose PR templates ask about AI use.

### Recommendations

Use only aggregate, error-corrected estimates with intervals. Report the model version. Re-check error rates on a
fresh labelled time slice before relying on the tool for a new period.

## How to Get Started with the Model

```bash
pip install "git+https://github.com/pradeeppeddineni/provscore-tool"
provscore score https://github.com/OWNER/REPO/pull/123
provscore aggregate scores.csv --band strong
```

The same model files also run in Node.js with no Python (see `npm/README.md` in the repository). The Node.js version
is a TypeScript port, checked against the Python package with golden tests.

## Training Details

### Training Data

125,843 public GitHub PRs created between 2025-06-01 and 2026-10-21: 119,271 labelled AI (tool traces such as a
"Generated with Claude Code" footer or an agent Co-authored-by line, or the author's own "yes, AI was used" answer)
and 6,572 labelled human (a clear "no AI" answer). See the dataset card for label rules, sources and hashing.

### Training Procedure

#### Preprocessing

AI disclosure sections, every checkbox line, "AI tool: ..." fields, tool names, trailers and third-party bot
summaries are removed from the title and description before any text signal is computed, so the model cannot read
the label. Only rows with both GraphQL and `.patch` data are used.

#### Training Hyperparameters

- 5 quantile bins per signal plus a missing bin; Laplace smoothing alpha = 1.0; ridge C = 0.3; class-balanced weights
- 5-fold repository-grouped cross-validation for the out-of-fold scores used by the isotonic calibration and thresholds
- Points to double the odds (PDO): 20

#### Speeds, Sizes

The model is a few hundred bin edges and point values in YAML. Scoring one PR is instant; fetching it takes 2 API
requests with a token (one GraphQL query and the `.patch` file), or up to 5 REST requests (usually 4 or 5) without one, not counting the `.patch`
file from GitHub's public patch server.

## Evaluation

### Testing Data, Factors & Metrics

#### Testing Data

Leave-one-**organization**-out: 74 held-out mixed repositories (at least 5 AI and 5 human PRs each) in 42
organizations; 8,999 AI and 4,404 human PRs; the 2,633 test authors are also removed from training. Thresholds are
chosen on training data only. Intervals are 95% cluster-bootstrap intervals (by organization).

#### Factors

Organization (held out), repository, label source.

#### Metrics

AUROC, balanced accuracy at the best training threshold, true- and false-positive rate at the strong (1%) band.

### Results

Leave one organization out (74 held-out repositories in 42 organizations):

| Measure | Value (95% interval) |
|---|---|
| AUROC | 0.870 (0.789 to 0.932) |
| Balanced accuracy | 0.764 (0.686 to 0.834) |
| Strong band TPR | 0.243 (0.140 to 0.347) |
| Strong band FPR | 0.0036 (0.001 to 0.010) |
| Weak band TPR / FPR | 0.504 / 0.034 |

#### Summary

The scorecard separates AI-assisted from human PRs in unseen organizations at balanced accuracy near 0.76, with every
score explained in points. At strict thresholds it misses most AI-assisted PRs. Use it to count, not to accuse.

## Environmental Impact

CPU only. No GPU was used.

## Technical Specifications

### Model Architecture and Objective

Binary classification (AI-assisted vs human) with a points scorecard; output calibrated to 0 to 100.

### Compute Infrastructure

#### Software

Python, NumPy, scikit-learn (training only), PyYAML. Scoring needs only NumPy, PyYAML and requests.

## Model Card Authors

Pradeep Peddineni

## Model Card Contact

Via the GitHub repository issues.
