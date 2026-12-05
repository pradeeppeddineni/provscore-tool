"""Loads the versioned rule file (regexes and feature parameters used by the signals)."""
import functools
import os

import yaml

DATA = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data")


@functools.lru_cache(maxsize=None)
def rules():
    with open(os.path.join(DATA, "rules.yaml"), encoding="utf-8") as f:
        return yaml.safe_load(f)


def fp(section):
    return rules()["feature_params"][section]
