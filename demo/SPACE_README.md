---
title: provscore
emoji: 📊
colorFrom: blue
colorTo: indigo
sdk: static
app_file: index.html
pinned: false
license: apache-2.0
short_description: Explainable AI-help score for GitHub PRs (aggregate use)
---

# provscore demo

Paste a public GitHub pull request link and see an explainable score from 0 to 100, a band, and the points each
signal added. Everything runs **in your browser**: the scorer is the Node.js/browser build of the provscore package (a TypeScript port that gives the same scores as the Python package), and
PR data comes straight from GitHub's public API, without a token. GitHub allows about 60 such requests per hour per
network, and one PR needs up to 6 (usually 5 or 6, including the PR's `.patch` file), so you can score about 10 PRs per hour. The three example links load saved results and use no requests.

The score is for estimating AI use across many PRs. It must not be used to judge, reject or sanction anyone.

Source code, the Python and Node.js packages, and the model and dataset cards:
[github.com/pradeeppeddineni/provscore-tool](https://github.com/pradeeppeddineni/provscore-tool).
