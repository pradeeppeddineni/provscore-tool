"""Turns a signal value into short plain text with its unit (for example 19.5 hours, 71% of lines, 6,003 characters).

Units come from `signal_names` in rules.yaml. A unit is a kind, optionally followed by ':' and a noun:
  num:<noun>   number with up to 1 decimal      num2     number with 2 decimals     yesno   1 -> yes, 0 -> no
  pct:<noun>   fraction shown as a percentage   dur_s / dur_min   duration given in seconds / minutes
  age_days     account age given in days        hour     hour of day as HH:MM       utc_offset   UTC+H or UTC+H:MM
  chars_ln / lines_ln   the model uses ln(1 + n); the text shows n back-converted
Rounding is half-up and done with integers, so the Python and Node.js packages print the same text."""
import math

NOT_AVAILABLE = "not available"


def _group(n):
    s = str(int(n))
    out = []
    while len(s) > 3:
        out.insert(0, s[-3:])
        s = s[:-3]
    out.insert(0, s)
    return ",".join(out)


def _num(x, dec):
    """x with at most `dec` decimals (trailing zeros dropped), thousands separators, half-up rounding."""
    k = 10 ** dec
    n = int(math.floor(abs(x) * k + 0.5))
    ip, fp = divmod(n, k)
    s = _group(ip)
    if dec and fp:
        s += "." + str(fp).rjust(dec, "0").rstrip("0")
    return ("-" if x < 0 and n else "") + s


def _with(text, noun):
    return f"{text} {noun}" if noun else text


def _duration(sec):
    a = abs(sec)
    sign = "-" if sec < 0 else ""
    if a < 90:
        s = _num(a, 0)
        return f"{sign}{s} second{'' if s == '1' else 's'}"
    if a < 5400:
        s = _num(a / 60, 0)
        return f"{sign}{s} minute{'' if s == '1' else 's'}"
    if a < 172800:
        return f"{sign}{_num(a / 3600, 1)} hours"
    return f"{sign}{_num(a / 86400, 1)} days"


def _age(days):
    if days < 60:
        s = _num(days, 0)
        return f"{s} day{'' if s == '1' else 's'}"
    if days < 730:
        return f"{_num(days / 30.4375, 0)} months"
    return f"{_num(days / 365.25, 1)} years"


def _clock(minutes_total):
    m = int(math.floor(minutes_total + 0.5)) % 1440
    return f"{str(m // 60).rjust(2, '0')}:{str(m % 60).rjust(2, '0')}"


def format_value(unit, value):
    """Plain-text value with its unit, or 'not available' when the signal could not be measured."""
    if value is None or (isinstance(value, float) and math.isnan(value)):
        return NOT_AVAILABLE
    kind, _, noun = (unit or "num").partition(":")
    x = float(value)
    if kind == "yesno":
        return "yes" if x >= 0.5 else "no"
    if kind == "pct":
        return _with(_num(x * 100, 0) + "%", noun)
    if kind == "num2":
        return _with(_num(x, 2), noun)
    if kind == "dur_s":
        return _duration(x)
    if kind == "dur_min":
        return _duration(x * 60)
    if kind == "age_days":
        return _age(x)
    if kind == "hour":
        return _clock(x * 60)
    if kind == "utc_offset":
        m = int(math.floor(abs(x) * 60 + 0.5))
        sign = "-" if x < 0 and m else "+"
        return f"UTC{sign}{m // 60}" + (f":{str(m % 60).rjust(2, '0')}" if m % 60 else "")
    if kind in ("chars_ln", "lines_ln"):
        n = max(0, int(math.floor(math.expm1(min(x, 30.0)) + 0.5)))   # lengths and line counts are never negative or huge
        word = "character" if kind == "chars_ln" else "line"
        return f"{_group(n)} {word}{'' if n == 1 else 's'}"
    return _with(_num(x, 1), noun)
