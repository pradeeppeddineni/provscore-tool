"""provscore: an explainable scorer for AI involvement in GitHub pull requests.

Scores are for error-corrected estimates over many PRs. They must never be used to judge,
reject, or sanction an individual PR or contributor."""
__version__ = "0.1.1"

from .scorer import Scorer, load_model  # noqa: E402,F401
