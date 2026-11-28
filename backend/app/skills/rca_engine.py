"""Deterministic RCA engine for the D2C campaign RCA framework (workbook v3-1 plus post-click checks).

`run()` compares the selected period with the prior baseline period for one tenant and works the
framework in this order:

  1. Always-check-first gates (ALL-DQ-01..05): partial day, dark/new campaign, concentration, mix vs rate.
  2. The funnel chain Spend → CPM → CTR → CPC → Clicks→Sessions → Session→ATC → ATC→Checkout →
     Checkout→Purchase → AOV → ROAS. The first step past its threshold is the "first broken step".
  3. Anomaly routing: the dashboard metric picks the library metric blocks; the segment responsible
     picks the platform (Meta / PMax / Search / Demand Gen).
  4. Every library check whose Auto Rule ID is set runs against the tenant database, plus the 12
     post-click ECON/META/PMAX checks. Checks that need platform or site access are listed in the
     verification checklist with their UI path and API fields.

No SQL is generated from user input and nothing is written. Steps that need GA4 sessions or the
checkout funnel are reported as `unmeasured`: Ecom Pulse does not ingest them.
"""

from __future__ import annotations

import json
import math
import statistics
from collections import defaultdict
from datetime import date, timedelta
from functools import lru_cache
from pathlib import Path
from typing import Callable

import pandas as pd

from app.services.analytics import AnalyticsEngine, Period

FRAMEWORK_PATH = Path(__file__).with_name("d2c_rca_framework.json")
PLAIN_PATH = Path(__file__).with_name("plain_language.json")

PARTIAL_DAY_RATIO = 0.60
MATERIAL_SHARE = 0.05
CONCENTRATION_SHARE = 0.60
MOVE_FLOOR = 0.05  # below this a metric is treated as unchanged when decomposing


@lru_cache(maxsize=1)
def framework() -> dict:
    return json.loads(FRAMEWORK_PATH.read_text(encoding="utf-8"))


def checks_by_id() -> dict[str, dict]:
    return {c["check_id"]: c for c in framework()["checks"]}


@lru_cache(maxsize=1)
def plain_language() -> dict:
    return json.loads(PLAIN_PATH.read_text(encoding="utf-8"))


def view(chk: dict) -> dict:
    """Business-language wording for a check, with the raw API/UI detail tucked under `technical`."""
    pl = plain_language()
    p = pl["checks"].get(chk["check_id"], {})
    return {
        "check_id": chk["check_id"],
        "title": p.get("title") or chk["what_to_check"],
        "why": p.get("why") or chk["why_it_matters"],
        "look_for": p.get("look_for"),
        "tool": pl["tools"].get(chk["source_system"], chk["source_system"]),
        "technical": {
            "ui_path": chk["ui_path"], "api_fields": chk["api_fields"], "report_resource": chk["report_resource"],
            "source_system": chk["source_system"], "workbook_question": chk["what_to_check"],
            "workbook_red_flag": chk["scenario_red_flag"],
        },
    }


def _seg(name: str) -> str:
    return name.title() if name in ("meta", "google") else name


def _month(iso: str) -> str:
    return date.fromisoformat(iso).strftime("%b %Y")


# --------------------------------------------------------------------------- helpers


def _div(a: float | None, b: float | None) -> float | None:
    if a is None or b is None or not b:
        return None
    return a / b


def _chg(cur: float | None, base: float | None) -> float | None:
    r = _div(cur, base)
    return None if r is None else r - 1.0


def _pct(v: float | None, digits: int = 1, signed: bool = True) -> str:
    if v is None:
        return "n/a"
    return f"{v * 100:+.{digits}f}%" if signed else f"{v * 100:.{digits}f}%"


def _sg(v: float) -> str:
    return "0" if abs(v) < 0.0005 else f"{v:+.3f}"


def _x(v: float | None) -> str:
    return "n/a" if v is None else f"{v:.2f}x"


def _num(v) -> float:
    try:
        f = float(v)
    except (TypeError, ValueError):
        return 0.0
    return 0.0 if math.isnan(f) else f


def infer_campaign_type(channel: str, campaign: str) -> str:
    """Map an ad row onto the workbook's campaign_type values (see Anomaly Routing)."""
    n = campaign.lower()
    if channel == "meta":
        if any(k in n for k in ("retarget", "remarket", "dpa")):
            return "Remarketing"
        if "lookalike" in n or " lal" in n:
            return "Lookalike"
        if "advantage" in n or "asc" in n.split():
            return "Advantage+"
        return "Interest"
    if "pmax" in n or "performance max" in n:
        return "Performance Max"
    if "shopping" in n:
        return "Shopping"
    if any(k in n for k in ("demand gen", "discovery", "youtube")):
        return "Demand Gen"
    if "display" in n:
        return "Display"
    return "Search"


def platform_for(channel: str, ctype: str) -> str:
    if channel == "meta":
        return "Meta"
    return framework()["anomaly_routing"]["campaign_type_platform"].get(ctype, "Search")


def _channel_of_platform(platform: str) -> str | None:
    return "meta" if platform == "Meta" else ("google" if platform in ("PMax", "Search", "Demand Gen") else None)


def mix_rate(seg0: dict[str, tuple[float, float]], seg1: dict[str, tuple[float, float]]) -> dict | None:
    """Split the change of metric = sum(num) / sum(den) into mix (weight shift) and rate (within-segment).

    mix_i = (w1 - w0) * r0, rate_i = w1 * (r1 - r0); new segments take r0 = r1 and dropped ones keep
    r1 = r0, so everything lands in mix and mix + rate equals the total change exactly.
    """
    d0 = sum(d for _, d in seg0.values())
    d1 = sum(d for _, d in seg1.values())
    if d0 <= 0 or d1 <= 0:
        return None
    base = sum(n for n, _ in seg0.values()) / d0
    cur = sum(n for n, _ in seg1.values()) / d1
    segs = []
    for name in sorted(set(seg0) | set(seg1)):
        n0, den0 = seg0.get(name, (0.0, 0.0))
        n1, den1 = seg1.get(name, (0.0, 0.0))
        w0, w1 = den0 / d0, den1 / d1
        r0 = n0 / den0 if den0 else None
        r1 = n1 / den1 if den1 else None
        r0 = r1 if r0 is None else r0
        r1 = r0 if r1 is None else r1
        mix = (w1 - w0) * (r0 or 0.0)
        rate = w1 * ((r1 or 0.0) - (r0 or 0.0))
        segs.append({"segment": name, "weight_before": w0, "weight_now": w1, "rate_before": r0,
                     "rate_now": r1, "mix": mix, "rate": rate, "total": mix + rate})
    mix_t = sum(s["mix"] for s in segs)
    rate_t = sum(s["rate"] for s in segs)
    segs.sort(key=lambda s: -abs(s["total"]))
    return {"baseline": base, "current": cur, "total": cur - base, "mix": mix_t, "rate": rate_t,
            "verdict": "mix" if abs(mix_t) > abs(rate_t) else "rate", "segments": segs}


# --------------------------------------------------------------------------- run context


class Run:
    def __init__(self, engine: AnalyticsEngine, period: Period, fmt: Callable[[float | None], str]):
        self.eng, self.period, self.fmt = engine, period, fmt
        fw = framework()
        self.chain = fw["funnel_chain"]
        self.cur_start, self.cur_end = period.start, period.end
        self.base_start, self.base_end = period.prev_start, period.prev_end
        self.history = engine.spend_rows(min(self.base_start, self.cur_end - timedelta(days=70)), self.cur_end)
        self.partial = self._partial_day()
        if self.partial["status"] == "fired":
            self.cur_end = self.cur_end - timedelta(days=1)  # do not score a part-reported day
        self.cur_days = max((self.cur_end - self.cur_start).days + 1, 1)
        self.base_days = max((self.base_end - self.base_start).days + 1, 1)
        self._chan: dict[str, dict[str, dict]] = {}
        self._camp: dict[str, pd.DataFrame] = {}
        self._econ: dict[str, list[dict]] = {}
        self._skus: dict[str, list[dict]] = {}
        self._pnl: dict[str, dict] = {}

    # ---- windows and raw aggregates
    def window(self, which: str) -> tuple[date, date]:
        return (self.cur_start, self.cur_end) if which == "cur" else (self.base_start, self.base_end)

    def days(self, which: str) -> int:
        return self.cur_days if which == "cur" else self.base_days

    def camp(self, which: str) -> pd.DataFrame:
        if which not in self._camp:
            s, e = self.window(which)
            h = self.history
            h = h[(h["spend_date"] >= s) & (h["spend_date"] <= e)]
            if len(h) == 0:
                df = pd.DataFrame(columns=["channel", "campaign", "spend", "impressions", "clicks", "platform_revenue"])
            else:
                df = h.groupby(["channel", "campaign"], as_index=False)[
                    ["spend", "impressions", "clicks", "platform_revenue"]].sum()
            self._camp[which] = df
        return self._camp[which]

    def chan(self, which: str) -> dict[str, dict]:
        if which not in self._chan:
            s, e = self.window(which)
            self._chan[which] = {c["channel"]: c for c in self.eng.channels(s, e)}
        return self._chan[which]

    def pnl(self, which: str) -> dict:
        if which not in self._pnl:
            self._pnl[which] = self.eng.pnl(*self.window(which))
        return self._pnl[which]

    def econ(self, which: str) -> list[dict]:
        if which not in self._econ:
            self._econ[which] = self.eng.order_econ(*self.window(which))
        return self._econ[which]

    def skus(self, which: str) -> list[dict]:
        if which not in self._skus:
            self._skus[which] = self.eng.skus(*self.window(which))["skus"]
        return self._skus[which]

    @property
    def paid_channels(self) -> list[str]:
        out = set()
        for which in ("cur", "base"):
            out |= {k for k, v in self.chan(which).items() if (v["ad_spend"] or 0) > 0}
        return sorted(out)

    def agg(self, which: str, scope: str | None = None) -> dict:
        df = self.camp(which)
        if scope:
            df = df[df["channel"] == scope]
        chans = [c for c in self.paid_channels if scope is None or c == scope]
        ch = self.chan(which)
        spend, impr, clicks = (_num(df[c].sum()) for c in ("spend", "impressions", "clicks"))
        plat = _num(df["platform_revenue"].sum())
        orders = sum(int(ch[c]["orders"]) for c in chans if c in ch)
        net = sum(_num(ch[c]["attributed_net_revenue"]) for c in chans if c in ch)
        days = self.days(which)
        return {
            "spend": spend, "impr": impr, "clicks": clicks, "plat_rev": plat, "orders": orders, "net": net,
            "days": days, "daily_spend": spend / days, "daily_orders": orders / days,
            "daily_clicks": clicks / days, "daily_net": net / days,
            "cpm": _div(spend * 1000, impr), "ctr": _div(clicks, impr), "cpc": _div(spend, clicks),
            "aov": _div(net, orders), "roas": _div(net, spend), "cpp": _div(spend, orders),
            "order_rate": _div(orders, clicks), "platform_roas": _div(plat, spend),
        }

    # ---- decomposition inputs
    def segments(self, metric: str, which: str, scope: str | None = None) -> dict[str, tuple[float, float]]:
        if metric in ("cpm", "ctr", "cpc"):
            df = self.camp(which)
            if scope:
                df = df[df["channel"] == scope]
            out = {}
            for r in df.to_dict("records"):
                if metric == "cpm":
                    out[r["campaign"]] = (r["spend"] * 1000, r["impressions"])
                elif metric == "ctr":
                    out[r["campaign"]] = (r["clicks"], r["impressions"])
                else:
                    out[r["campaign"]] = (r["spend"], r["clicks"])
            return out
        ch = self.chan(which)
        out = {}
        for c in self.paid_channels:
            if scope and c != scope:
                continue
            row = ch.get(c)
            if not row:
                continue
            net, spend, orders = _num(row["attributed_net_revenue"]), _num(row["ad_spend"]), int(row["orders"])
            out[c] = {"roas": (net, spend), "aov": (net, orders), "cpp": (spend, orders)}[metric]
        return out

    def decomp(self, metric: str, scope: str | None = None) -> dict | None:
        if metric not in ("cpm", "ctr", "cpc", "roas", "aov", "cpp"):
            return None
        return mix_rate(self.segments(metric, "base", scope), self.segments(metric, "cur", scope))

    # ---- gate 1: partial day
    def _partial_day(self) -> dict:
        h = self.history
        daily = h.groupby("spend_date")["impressions"].sum()
        end = self.cur_end
        refs = [_num(daily.get(end - timedelta(days=7 * k), 0.0)) for k in range(1, 9)]
        refs = [v for v in refs if v > 0]
        latest = _num(daily.get(end, 0.0))
        if len(refs) < 3:
            return {"status": "no_data", "evidence": "Fewer than 3 same-weekday days of history to compare against.",
                    "data": {}}
        med = statistics.median(refs)
        ratio = latest / med if med else 0.0
        fired = ratio < PARTIAL_DAY_RATIO
        ev = (f"Impressions on {end:%d %b} were {ratio * 100:.0f}% of the same-weekday median "
              f"({int(latest):,} vs {int(med):,})"
              + (": day excluded from scoring." if fired else "."))
        return {"status": "fired" if fired else "clear", "evidence": ev, "data": {"ratio": ratio, "day": end.isoformat()}}


# --------------------------------------------------------------------------- funnel chain


def evaluate_chain(r: Run) -> list[dict]:
    cur, base = r.agg("cur"), r.agg("base")
    out = []
    values = {
        "spend": ("daily_spend", "money"), "cpm": ("cpm", "money"), "ctr": ("ctr", "pct"), "cpc": ("cpc", "money"),
        "aov": ("aov", "money"), "roas": ("roas", "ratio"),
    }
    roas_chg = _chg(cur["roas"], base["roas"])
    for step in r.chain:
        key = step["step"]
        rec = {"order": step["order"], "step": key, "label": step["label"], "metric_block": step["metric_block"],
               "threshold": step["threshold"], "adverse": step["adverse"], "current": None, "baseline": None,
               "change_pct": None, "format": None, "status": "unmeasured", "note": step["measure"]}
        if key in values:
            field, fmt_kind = values[key]
            c, b = cur[field], base[field]
            ch = _chg(c, b)
            rec.update(current=c, baseline=b, change_pct=ch, format=fmt_kind)
            if ch is None:
                rec["status"] = "no_baseline"
            else:
                thr = step["threshold"]
                if key == "spend":
                    # Scaling spend is only a break when it did not pay for itself.
                    broken = ch <= -thr or (ch >= thr and (roas_chg or 0) <= -MOVE_FLOOR)
                elif step["adverse"] == "up":
                    broken = ch >= thr
                else:
                    broken = ch <= -thr
                rec["status"] = "broken" if broken else "ok"
                rec["note"] = step["measure"]
        out.append(rec)
    return out


def responsible_segment(r: Run, step: str) -> dict:
    """Largest contributor to the step's move, at campaign grain where we have it."""
    camp_cur, camp_base = r.camp("cur"), r.camp("base")
    cd, bd = r.cur_days, r.base_days
    spend_delta: dict[str, tuple[str, float]] = {}
    for df, sign, days in ((camp_cur, 1, cd), (camp_base, -1, bd)):
        for row in df.to_dict("records"):
            ch, nm = spend_delta.get(row["campaign"], (row["channel"], 0.0))
            spend_delta[row["campaign"]] = (ch, nm + sign * row["spend"] / days)
    if step in ("cpm", "ctr", "cpc"):
        d = r.decomp(step)
        if d and d["segments"]:
            name = d["segments"][0]["segment"]
            ch = next((c for c, n in [(x["channel"], x["campaign"]) for x in camp_cur.to_dict("records")
                                      + camp_base.to_dict("records")] if n == name), "meta")
            return {"channel": ch, "campaign": name, "grain": "campaign", "decomp": d}
    metric = step if step in ("aov", "roas") else "roas"
    d = r.decomp(metric)
    channel = d["segments"][0]["segment"] if d and d["segments"] else (r.paid_channels[0] if r.paid_channels else "meta")
    if step == "spend":
        ranked = sorted(spend_delta.items(), key=lambda kv: -abs(kv[1][1]))
        if ranked:
            return {"channel": ranked[0][1][0], "campaign": ranked[0][0], "grain": "campaign", "decomp": d}
    in_channel = {k: v for k, v in spend_delta.items() if v[0] == channel}
    campaign = max(in_channel.items(), key=lambda kv: abs(kv[1][1]))[0] if in_channel else None
    return {"channel": channel, "campaign": campaign, "grain": "channel", "decomp": d}


# --------------------------------------------------------------------------- rules
# Each rule: (Run, check, ctx) -> {"status": fired|clear|no_data, "evidence": str, "data": {...}}


def _out(status: str, evidence: str, **data) -> dict:
    return {"status": status, "evidence": evidence, "data": data}


def _scope_for(chk: dict, ctx: dict) -> str | None:
    return _channel_of_platform(chk["platform"]) if chk["platform"] != "All" else None


def rule_partial_day(r, chk, ctx):
    return r.partial


def rule_campaign_dark(r, chk, ctx):
    scope = _scope_for(chk, ctx)
    cur_df = r.history[(r.history["spend_date"] >= r.cur_start) & (r.history["spend_date"] <= r.cur_end)]
    base_df = r.history[(r.history["spend_date"] >= r.base_start) & (r.history["spend_date"] <= r.base_end)]
    if scope:
        cur_df, base_df = cur_df[cur_df["channel"] == scope], base_df[base_df["channel"] == scope]
    if len(base_df) == 0:
        return _out("no_data", "No baseline spend to compare against.")
    base_tot = _num(base_df["spend"].sum())
    cur_tot = _num(cur_df["spend"].sum())
    tail_start = r.cur_end - timedelta(days=2)
    tail = cur_df[cur_df["spend_date"] >= tail_start].groupby("campaign")["spend"].sum()
    base_by = base_df.groupby("campaign")["spend"].sum()
    cur_by = cur_df.groupby("campaign")["spend"].sum()
    dark, new = [], []
    for name, spend in base_by.items():
        share = spend / base_tot if base_tot else 0
        if share >= MATERIAL_SHARE and _num(tail.get(name, 0.0)) <= 0:
            dark.append((name, share))
    for name, spend in cur_by.items():
        share = spend / cur_tot if cur_tot else 0
        if name not in base_by.index and share >= MATERIAL_SHARE:
            new.append((name, share))
    if not dark and not new:
        return _out("clear", "No campaign with material baseline spend went dark in the last 3 days, and no new campaign is taking real budget.")
    bits = [f"{n} stopped ({s * 100:.0f}% of baseline spend, nothing in the last 3 days)" for n, s in dark]
    bits += [f"{n} launched with no history ({s * 100:.0f}% of current spend)" for n, s in new]
    return _out("fired", "; ".join(bits) + ".", dark=[n for n, _ in dark], new=[n for n, _ in new])


def rule_concentration(r, chk, ctx):
    head = ctx["headline_decomp"]
    if head is not None:
        segs = [(s["segment"], s["total"]) for s in head["segments"]]
        what = ctx["headline_label"]
    else:
        segs = []
        what = "spend"
    if not segs:
        cd, bd = r.cur_days, r.base_days
        acc = defaultdict(float)
        for row in r.camp("cur").to_dict("records"):
            acc[row["campaign"]] += row["spend"] / cd
        for row in r.camp("base").to_dict("records"):
            acc[row["campaign"]] -= row["spend"] / bd
        segs = list(acc.items())
        what = "daily spend"
    gross = sum(abs(v) for _, v in segs)
    if len(segs) < 2 or gross <= 0:
        return _out("no_data", "Fewer than two segments with a measurable move.")
    top = max(segs, key=lambda s: abs(s[1]))
    share = abs(top[1]) / gross
    fired = share >= CONCENTRATION_SHARE
    return _out("fired" if fired else "clear",
                f"{_seg(top[0])} carries {share * 100:.0f}% of the {what} move across {len(segs)} segments"
                + (": start there, not at account level." if fired else ": spread across segments."),
                segment=top[0], share=share)


MIX_METRIC = {"CPM": "cpm", "CPC": "cpc", "ROAS": "roas", "CPP": "cpp", "AOV": "aov", "CTR": "ctr"}


def rule_mix_rate(r, chk, ctx):
    metric = MIX_METRIC.get(chk["metric"])
    if chk["metric"] == "Data quality":
        d, label = ctx["headline_decomp"], ctx["headline_label"]
    elif metric:
        d, label = r.decomp(metric, _scope_for(chk, ctx)), metric.upper()
    else:
        return _out("no_data", f"{chk['metric']} needs GA4 sessions, which Ecom Pulse does not ingest.")
    if d is None:
        return _out("no_data", "No overlapping baseline to split.")
    chg = _chg(d["current"], d["baseline"])
    if chg is None or abs(chg) < MOVE_FLOOR:
        return _out("clear", f"{label} moved {_pct(chg)}; too small to split into mix and rate.", split=_split(d))
    fired = d["verdict"] == "mix"
    return _out("fired" if fired else "clear",
                f"{label} {_pct(chg)}: budget shifts explain {_sg(d['mix'])}, performance changes explain {_sg(d['rate'])}"
                + (" (budget moved to weaker segments)." if fired else " (segments performed differently at the same budget split)."),
                split=_split(d))


def _split(d: dict) -> dict:
    return {"mix": d["mix"], "rate": d["rate"], "total": d["total"], "verdict": d["verdict"]}


def rule_shape(r, chk, ctx):
    scope = _scope_for(chk, ctx)
    h = r.history if scope is None else r.history[r.history["channel"] == scope]
    daily = h.groupby("spend_date")[["clicks", "impressions"]].sum()
    last = [r.cur_end - timedelta(days=i) for i in range(3, -1, -1)]
    vals = []
    for d in last:
        if d not in daily.index or daily.loc[d, "impressions"] <= 0:
            return _out("no_data", "Fewer than four recent days of CTR data.")
        vals.append(daily.loc[d, "clicks"] / daily.loc[d, "impressions"])
    prev, latest = vals[:3], vals[3]
    m = statistics.mean(prev)
    jump = _chg(latest, m)
    flat_before = (max(prev) - min(prev)) / m < 0.05 if m else False
    fired = jump is not None and abs(jump) >= 0.10 and flat_before
    return _out("fired" if fired else "clear",
                f"Click-through rate on {last[-1]:%d %b} is {_pct(jump)} vs the three days before"
                + (", which were flat: a step on one date." if fired else ": a gradual slide or no break."),
                jump=jump)


def rule_all_segments(r, chk, ctx):
    scope = _scope_for(chk, ctx)
    cur, base = r.segments("cpm", "cur", scope), r.segments("cpm", "base", scope)
    tot = sum(d for _, d in base.values())
    moved, seen = 0, 0
    for name, (n0, d0) in base.items():
        if d0 <= 0 or name not in cur or cur[name][1] <= 0:
            continue
        if d0 / tot < MATERIAL_SHARE:
            continue
        seen += 1
        if _chg(cur[name][0] / cur[name][1], n0 / d0) >= 0.10:
            moved += 1
    if seen < 2:
        return _out("no_data", "Fewer than two comparable campaigns.")
    fired = moved / seen >= 0.8
    return _out("fired" if fired else "clear",
                f"Cost of reaching people (CPM) rose 10% or more in {moved} of {seen} campaigns" + (": a market-wide move." if fired else "."),
                moved=moved, seen=seen)


def rule_click_session(r, chk, ctx):
    return _out("no_data", "Needs site-visit data by campaign, which isn't connected to Ecom Pulse (it has clicks and orders only).")


def _parts(r, which: str, keys: list[tuple[str, int]], scope):
    a = r.agg(which, scope)
    return {k: (a[k], e) for k, e in keys}


PARTS_BY_CHECK = {
    # id: (metric label, [(field, exponent)], adverse direction, threshold, require both adverse)
    "META-CPC-01": ("CPC", [("cpm", 1), ("ctr", -1)], "up", 0.15, False),
    "META-CPC-02": ("CPC", [("cpm", 1), ("ctr", -1)], "up", 0.15, True),
    "META-CPP-01": ("CPP", [("cpc", 1), ("order_rate", -1)], "up", 0.15, False),
    "META-ROAS-01": ("ROAS", [("daily_net", 1), ("daily_spend", -1)], "down", 0.10, False),
    "SRCH-ROAS-02": ("ROAS", [("aov", 1), ("order_rate", 1), ("cpc", -1)], "down", 0.10, False),
}
PART_LABEL = {"cpm": "reach cost (CPM)", "ctr": "click-through rate", "cpc": "cost per click",
              "order_rate": "click-to-order rate", "daily_net": "revenue", "daily_spend": "spend", "aov": "order value"}
METRIC_LABEL = {"CPC": "Cost per click", "CPP": "Cost per order", "ROAS": "Return on ad spend"}


def rule_cpc_parts(r, chk, ctx):
    label, keys, adverse, thr, both = PARTS_BY_CHECK[chk["check_id"]]
    scope = _scope_for(chk, ctx)
    cur, base = r.agg("cur", scope), r.agg("base", scope)
    contrib, changes = {}, {}
    for field, exp in keys:
        c, b = cur[field], base[field]
        if not c or not b:
            return _out("no_data", f"No {PART_LABEL[field]} in one of the periods.")
        changes[field] = c / b - 1
        contrib[field] = exp * math.log(c / b)
    total = sum(contrib.values())
    total_chg = math.exp(total) - 1
    bad = total_chg >= thr if adverse == "up" else total_chg <= -thr
    sign = 1 if adverse == "up" else -1
    adverse_parts = {k: sign * v for k, v in contrib.items()}
    dominant = max(adverse_parts, key=adverse_parts.get)
    text = ", ".join(f"{PART_LABEL[k]} {_pct(v)}" for k, v in changes.items())
    if both:
        bad = bad and all(v >= 0.05 for v in adverse_parts.values() if True) if len(adverse_parts) == 2 else bad
    if not bad:
        return _out("clear", f"{METRIC_LABEL[label]} {_pct(total_chg)} ({text}); inside tolerance.", dominant=None)
    extra = ""
    if label == "CPC" and cur["cpm"] and cur["ctr"] and base["cpm"]:
        extra = (f" At the earlier reach cost and today's click rate, a click would cost {r.fmt(base['cpm'] / (cur['ctr'] * 1000))}; "
                 f"it actually costs {r.fmt(cur['cpc'])}.")
    return _out("fired", f"{METRIC_LABEL[label]} {_pct(total_chg)} ({text}); {PART_LABEL[dominant]} moved more.{extra}",
                dominant=PART_LABEL[dominant], dominant_key=dominant)


def rule_funnel_step(r, chk, ctx):
    fb = ctx["first_broken"]
    if fb is None or fb["step"] == "post_click":
        return _out("clear", "No pre-click funnel step is past its threshold.")
    return _out("fired", f"First broken step is {fb['label']} ({_pct(fb['change_pct'])}).", step=fb["step"])


def rule_aov(r, chk, ctx):
    scope = _scope_for(chk, ctx)
    cur, base = r.agg("cur", scope), r.agg("base", scope)
    aov_chg, ord_chg = _chg(cur["aov"], base["aov"]), _chg(cur["daily_orders"], base["daily_orders"])
    if aov_chg is None or ord_chg is None:
        return _out("no_data", "No orders in one of the periods.")
    if chk["check_id"] == "META-AOV-02":
        disc_c = r.pnl("cur")["discounts"] / r.pnl("cur")["gross_revenue"] if r.pnl("cur")["gross_revenue"] else None
        disc_b = r.pnl("base")["discounts"] / r.pnl("base")["gross_revenue"] if r.pnl("base")["gross_revenue"] else None
        fired = aov_chg <= -0.10 and ord_chg >= -0.05
        return _out("fired" if fired else "clear",
                    f"Order value (AOV) {_pct(aov_chg)}, orders per day {_pct(ord_chg)}; discount rate {_pct(disc_b, signed=False)} → "
                    f"{_pct(disc_c, signed=False)}" + (": discount or bundle likely." if fired else "."))
    # META-ROAS-02: AOV or volume behind the revenue move?
    rev_chg = _chg(cur["daily_net"], base["daily_net"])
    la, lo = math.log(1 + aov_chg), math.log(1 + ord_chg) if ord_chg > -1 else -9
    adverse = rev_chg is not None and rev_chg <= -0.10
    aov_led = adverse and la < 0 and abs(la) >= abs(min(lo, 0))
    return _out("fired" if aov_led else "clear",
                f"Revenue {_pct(rev_chg)} = order value {_pct(aov_chg)} × orders per day {_pct(ord_chg)}"
                + ("; order value is the larger drag." if aov_led else "; not driven by order value." if adverse else "."))


def rule_vol_purchase(r, chk, ctx):
    scope = _scope_for(chk, ctx)
    cur, base = r.agg("cur", scope), r.agg("base", scope)
    o, c = _chg(cur["daily_orders"], base["daily_orders"]), _chg(cur["daily_clicks"], base["daily_clicks"])
    if o is None or c is None:
        return _out("no_data", "No orders or clicks in one of the periods.")
    note = " Site visits aren't connected, so clicks are used as a stand-in."
    if chk["check_id"] == "META-VOL-01":
        fired = o <= -0.10 and c >= -0.05
        return _out("fired" if fired else "clear",
                    f"Orders per day {_pct(o)} while clicks {_pct(c)}" + (": the fall is after the click." if fired else ".") + note)
    fired = o <= -0.10 and c <= -0.10 and abs(o - c) <= 0.10
    return _out("fired" if fired else "clear",
                f"Orders per day {_pct(o)} and clicks {_pct(c)}" + (": the whole funnel fell together, so check ad delivery and pacing." if fired else ".") + note)


def rule_spend(r, chk, ctx):
    scope = _scope_for(chk, ctx)
    cur, base = r.agg("cur", scope), r.agg("base", scope)
    s = _chg(cur["daily_spend"], base["daily_spend"])
    if s is None:
        return _out("no_data", "No baseline spend.")
    if chk["check_id"] == "META-ROAS-03":
        ro = _chg(cur["roas"], base["roas"])
        fired = s >= 0.30 and (ro or 0) <= -0.05
        return _out("fired" if fired else "clear", f"Daily spend {_pct(s)} with return on ad spend {_pct(ro)}"
                    + (": scaled faster than returns kept up." if fired else "."))
    fired = abs(s) >= 0.25
    return _out("fired" if fired else "clear",
                f"Daily spend {_pct(s)} ({r.fmt(base['daily_spend'])} → {r.fmt(cur['daily_spend'])} per day)"
                + ("; confirm it matches a budget change in the platform's change history." if fired else "."))


def rule_offsetting(r, chk, ctx):
    cd, bd = r.cur_days, r.base_days
    by_type: dict[str, float] = defaultdict(float)
    base_total = 0.0
    for which, sign, days in (("cur", 1, cd), ("base", -1, bd)):
        for row in r.camp(which).to_dict("records"):
            by_type[infer_campaign_type(row["channel"], row["campaign"])] += sign * row["spend"] / days
            if which == "base":
                base_total += row["spend"] / days
    if not base_total:
        return _out("no_data", "No baseline spend.")
    up = {k: v for k, v in by_type.items() if v / base_total >= 0.10}
    down = {k: v for k, v in by_type.items() if v / base_total <= -0.10}
    gross = sum(abs(v) for v in by_type.values())
    net = abs(sum(by_type.values()))
    fired = bool(up and down and gross and net / gross <= 0.25)
    return _out("fired" if fired else "clear",
                (f"{', '.join(up)} up while {', '.join(down)} down; account spend nearly unchanged." if fired
                 else "No campaign type gained spend as another lost it."))


# ---- post-click (ECON / META / PMAX) rules


def _econ_by(r, which, channel=None):
    rows = [x for x in r.econ(which) if channel is None or x["channel"] == channel]
    keys = ["orders", "rto_orders", "refunded_orders", "delivered_orders", "gross", "discounts", "returns", "cogs",
            "rto_shipping"]
    tot = {k: sum(x[k] for x in rows) for k in keys}
    tot["cod_orders"] = sum(x["orders"] for x in rows if x["payment_method"] == "cod")
    tot["cod_rto"] = sum(x["rto_orders"] for x in rows if x["payment_method"] == "cod")
    return tot


def rule_econ_cm1(r, chk, ctx):
    c, b = r.pnl("cur"), r.pnl("base")
    if c["cm1_pct"] is None or b["cm1_pct"] is None:
        return _out("no_data", "No revenue in one of the periods.")
    bps = (c["cm1_pct"] - b["cm1_pct"]) * 1e4
    gaov = _chg(_div(c["gross_revenue"], c["orders"]), _div(b["gross_revenue"], b["orders"]))
    fired = bps < -300 and gaov is not None and abs(gaov) <= 0.05
    return _out("fired" if fired else "clear",
                f"Gross margin after product cost (CM1) went from {_pct(b['cm1_pct'], signed=False)} to {_pct(c['cm1_pct'], signed=False)} "
                f"of net revenue ({bps / 100:+.1f} points) while order value moved {_pct(gaov)}.")


def rule_econ_cm2(r, chk, ctx):
    c = r.pnl("cur")
    plat = r.agg("cur")["platform_roas"]
    if plat is None:
        return _out("no_data", "No paid spend in the period.")
    fired = plat > 2.5 and c["cm2"] < 0
    return _out("fired" if fired else "clear",
                f"Ad platforms report {_x(plat)} return, but after returns, shipping, fees and ad spend contribution (CM2) is "
                f"{r.fmt(c['cm2'])} ({_pct(c['cm2_pct'], signed=False)} of net revenue)"
                + (": the platform number is hiding a loss." if fired else "."))


def _true_cac_rows(r, which):
    rows = []
    for ch in r.paid_channels:
        e = _econ_by(r, which, ch)
        spend = _num(r.chan(which).get(ch, {}).get("ad_spend"))
        if not e["orders"] or not spend:
            continue
        cpp = spend / e["orders"]
        rto = e["rto_orders"] / e["orders"]
        true_cac = cpp / (1 - rto) if rto < 1 else None
        cm1 = e["gross"] - e["discounts"] - e["returns"] - e["cogs"]
        be = _div(cm1, e["delivered_orders"])
        rows.append({"channel": ch, "cpp": cpp, "rto": rto, "true_cac": true_cac, "break_even": be,
                     "cod_share": e["cod_orders"] / e["orders"], "cod_rto": _div(e["cod_rto"], e["cod_orders"])})
    return rows


def rule_econ_rto_cac(r, chk, ctx):
    rows = _true_cac_rows(r, "cur")
    if not rows:
        return _out("no_data", "No attributed orders on a paid channel.")
    bad = [x for x in rows if x["true_cac"] is not None and x["break_even"] is not None and x["true_cac"] > x["break_even"]]
    text = "; ".join(f"{_seg(x['channel'])}: the platform says {r.fmt(x['cpp'])} per order, but with {x['rto'] * 100:.1f}% of orders "
                     f"returned undelivered (RTO) the real cost per delivered order is {r.fmt(x['true_cac'])} "
                     f"(True CAC = cost per order ÷ (1 − RTO%)) against {r.fmt(x['break_even'])} margin per delivered order" for x in rows)
    return _out("fired" if bad else "clear", text + ("." if not bad else f"; {' and '.join(_seg(x['channel']) for x in bad)} {'is' if len(bad) == 1 else 'are'} losing money on each new customer."),
                channels=[x["channel"] for x in bad])


def rule_econ_rto_cost(r, chk, ctx):
    e, c = _econ_by(r, "cur"), r.pnl("cur")
    if not c["net_revenue"]:
        return _out("no_data", "No net revenue.")
    share = e["rto_shipping"] / c["net_revenue"]
    return _out("fired" if share > 0.08 else "clear",
                f"{e['rto_orders']} orders returned undelivered (RTO) cost {r.fmt(e['rto_shipping'])} in shipping, {share * 100:.1f}% of net revenue (guardrail: 8%).")


def rule_econ_return_quality(r, chk, ctx):
    cur = {s["sku"]: s for s in r.skus("cur")}
    base = {s["sku"]: s for s in r.skus("base")}
    hits = []
    for sku, s in cur.items():
        b = base.get(sku)
        if not b or s["orders"] < 10 or not b["return_rate"] or s["return_rate"] is None:
            continue
        if s["return_rate"] > 1.5 * b["return_rate"] and s["return_rate"] >= 0.05:
            hits.append((s["return_rate"] / b["return_rate"], s["name"], b["return_rate"], s["return_rate"]))
    if not hits:
        return _out("clear", "No SKU with 10+ orders has a return rate above 1.5x its baseline.")
    hits.sort(reverse=True)
    return _out("fired", "Return rate up: " + "; ".join(f"{n} {_pct(b, signed=False)} → {_pct(c, signed=False)} ({m:.1f}x)" for m, n, b, c in hits[:3]) + ".",
                skus=[h[1] for h in hits])


def rule_econ_mer(r, chk, ctx):
    c, b = r.agg("cur"), r.agg("base")
    pc, pb = r.pnl("cur"), r.pnl("base")
    mer_c, mer_b = pc["blended_mer"], pb["blended_mer"]
    mer_chg, plat_chg = _chg(mer_c, mer_b), _chg(c["platform_roas"], b["platform_roas"])
    if mer_chg is None or plat_chg is None:
        return _out("no_data", "No paid spend in one of the periods.")
    fired = mer_chg < -0.15 and plat_chg >= -0.05
    return _out("fired" if fired else "clear",
                f"Ad platforms' own ROAS moved {_pct(plat_chg)}, but total revenue per rupee of ad spend (MER) went {_x(mer_b)} → {_x(mer_c)} ({_pct(mer_chg)}).")


def rule_econ_sku_spend(r, chk, ctx):
    skus = r.skus("cur")
    tot = sum(s["ad_spend"] or 0 for s in skus)
    if not tot:
        return _out("no_data", "No SKU-level ad spend.")
    bad = [s for s in skus if (s["cm2"] or 0) < 0 or (s["return_rate"] or 0) > 0.25]
    share = sum(s["ad_spend"] or 0 for s in bad) / tot
    names = ", ".join(s["name"] for s in sorted(bad, key=lambda s: -(s["ad_spend"] or 0))[:3])
    return _out("fired" if share > 0.25 else "clear",
                f"{share * 100:.0f}% of ad spend is on {len(bad)} product{'s' if len(bad) != 1 else ''} that lose money after costs or have over 25% returns" + (f" ({names})." if bad else "."),
                skus=[s["sku"] for s in bad])


def rule_econ_hero_share(r, chk, ctx):
    cur, base = r.skus("cur"), {s["sku"]: s for s in r.skus("base")}
    heroes = [s["sku"] for s in cur if s["segment"] == "hero"]
    if not heroes:
        return _out("clear", "No hero SKUs in the current period.")
    tot_c, tot_b = sum(s["orders"] for s in cur), sum(s["orders"] for s in base.values())
    h_c = sum(s["orders"] for s in cur if s["sku"] in heroes)
    h_b = sum(base[k]["orders"] for k in heroes if k in base)
    share_c, share_b = _div(h_c, tot_c), _div(h_b, tot_b)
    spend = _chg(r.agg("cur")["daily_spend"], r.agg("base")["daily_spend"])
    drop = _chg(share_c, share_b)
    if drop is None or spend is None:
        return _out("no_data", "No baseline orders.")
    fired = drop < -0.20 and abs(spend) <= 0.10
    return _out("fired" if fired else "clear",
                f"Best-seller (hero) products' share of orders {_pct(share_b, signed=False)} → {_pct(share_c, signed=False)} ({_pct(drop)}) with daily spend {_pct(spend)}.")


def _recent_cohorts(r, n=3):
    rows = r.eng.cohort_econ()
    return [c for c in rows if 1 in c["cm1_per_customer"]][-n:]


def rule_econ_cohort_payback(r, chk, ctx):
    rows = _recent_cohorts(r)
    if not rows:
        return _out("no_data", "No cohort has an observed M1 yet.")
    bad, parts = [], []
    for c in rows:
        m = 2 if 2 in c["cm1_per_customer"] else 1
        true_cac = _div(c["cac"], 1 - (c["m0_rto_share"] or 0))
        cm1 = c["cm1_per_customer"][m]
        if not true_cac or cm1 is None:
            continue
        ratio = cm1 / true_cac
        parts.append(f"{_month(c['cohort_month'])} customers: by month {m} they had paid back {ratio * 100:.0f}% of their acquisition cost (target 60%+)")
        if ratio < 0.60:
            bad.append(c["cohort_month"][:7])
    if not parts:
        return _out("no_data", "No cohort CAC to compare.")
    return _out("fired" if bad else "clear", "; ".join(parts) + ".", cohorts=bad)


def rule_econ_cohort_discount(r, chk, ctx):
    rows = r.eng.cohort_econ()
    rets = [c["m1_retention"] for c in rows if c["m1_retention"] is not None]
    if len(rets) < 3:
        return _out("no_data", "Need at least three cohorts with an observed M1.")
    med = statistics.median(rets)
    hits = [c for c in rows[-4:] if (c["m0_discount_rate"] or 0) > 0.20 and c["m1_retention"] is not None
            and c["m1_retention"] < 0.7 * med]
    recent = [c for c in rows[-4:] if c["m1_retention"] is not None]
    txt = "; ".join(f"{_month(c['cohort_month'])}: {(c['m0_discount_rate'] or 0) * 100:.0f}% discount on first orders, "
                    f"{c['m1_retention'] * 100:.1f}% came back in month 1" for c in recent)
    return _out("fired" if hits else "clear", f"Typical month-1 repeat rate is {med * 100:.1f}%. {txt}.", cohorts=[c["cohort_month"][:7] for c in hits])


def rule_meta_cod_quality(r, chk, ctx):
    e = _econ_by(r, "cur", "meta")
    if not e["orders"]:
        return _out("no_data", "No Meta-attributed orders.")
    cod, rto = e["cod_orders"] / e["orders"], e["rto_orders"] / e["orders"]
    spend_chg = _chg(r.agg("cur", "meta")["daily_spend"], r.agg("base", "meta")["daily_spend"])
    rows = [x for x in _true_cac_rows(r, "cur") if x["channel"] == "meta"]
    tc = (f" Real cost per delivered order (True CAC): {r.fmt(rows[0]['cpp'])} ÷ (1 − {rto * 100:.1f}%) = {r.fmt(rows[0]['true_cac'])}." if rows else "")
    fired = cod > 0.65 and rto > 0.25 and (spend_chg or 0) > 0
    return _out("fired" if fired else "clear",
                f"Meta orders: {cod * 100:.0f}% COD, {rto * 100:.0f}% returned undelivered (RTO), daily spend {_pct(spend_chg)} (Meta total; ad-set detail isn't connected)." + tc)


def rule_pmax_margin_skew(r, chk, ctx):
    def low_share(which):
        rows = r.eng.channel_sku_revenue("google", *r.window(which))
        tot = sum(x["net_revenue"] for x in rows)
        low = sum(x["net_revenue"] for x in rows if x["margin"] is not None and x["margin"] < 0.35)
        return _div(low, tot), tot
    lc, vc = low_share("cur")
    lb, vb = low_share("base")
    if lc is None or lb is None:
        return _out("no_data", "No Google-attributed revenue in one of the periods.")
    holds = _chg(vc, vb) >= -0.05
    fired = holds and lc - lb >= 0.10
    return _out("fired" if fired else "clear",
                f"Google revenue {_pct(_chg(vc, vb))}; share from products with under 35% margin {_pct(lb, signed=False)} → {_pct(lc, signed=False)}.")


RULES: dict[str, Callable] = {
    "partial_day": rule_partial_day, "campaign_dark": rule_campaign_dark, "concentration": rule_concentration,
    "mix_rate": rule_mix_rate, "shape": rule_shape, "all_segments": rule_all_segments,
    "cpc_parts": rule_cpc_parts, "click_session": rule_click_session, "funnel_step": rule_funnel_step,
    "aov": rule_aov, "vol_purchase": rule_vol_purchase, "spend": rule_spend, "offsetting": rule_offsetting,
    "econ_cm1": rule_econ_cm1, "econ_cm2": rule_econ_cm2, "econ_rto_cac": rule_econ_rto_cac,
    "econ_rto_cost": rule_econ_rto_cost, "econ_return_quality": rule_econ_return_quality, "econ_mer": rule_econ_mer,
    "econ_sku_spend": rule_econ_sku_spend, "econ_hero_share": rule_econ_hero_share,
    "econ_cohort_payback": rule_econ_cohort_payback, "econ_cohort_discount": rule_econ_cohort_discount,
    "meta_cod_quality": rule_meta_cod_quality, "pmax_margin_skew": rule_pmax_margin_skew,
}

ACTIONS: dict[str, tuple[str, str, int]] = {
    "partial_day": ("Do not act on the latest day. Re-pull it after the 24–72h reporting lag and re-run this check.", "Analyst", 24),
    "campaign_dark": ("Restart or replace the campaign that stopped, or confirm the stop was intended and rebase targets.", "Paid media lead", 24),
    "concentration": ("Work the concentrated segment first; hold account-level changes until it is resolved.", "Paid media lead", 24),
    "shape": ("Find what changed on the step date: creative publish, budget edit, tracking or site release.", "Paid media lead", 24),
    "all_segments": ("CPM rose everywhere: treat it as auction pressure. Adjust pacing and bids, not creative.", "Paid media lead", 48),
    "cpc_parts": ("Run the platform checklist for the part that moved more; the other part is secondary.", "Paid media lead", 48),
    "aov": ("Check active discounts, bundles and product mix against the AOV drop.", "Growth lead", 48),
    "vol_purchase": ("Walk the funnel checks (site speed, checkout, payment) before touching campaigns.", "Ecommerce lead", 48),
    "spend": ("Match the spend change to the platform's change history and confirm it was intended.", "Paid media lead", 24),
    "offsetting": ("Check whether campaigns are competing for the same demand; consolidate or exclude overlap.", "Paid media lead", 72),
    "econ_cm1": ("Audit COGS, packaging and per-order shipping/COD fees against the previous period's rates.", "Ops lead", 72),
    "econ_cm2": ("Set budgets on CM2, not platform ROAS, until contribution is positive again.", "Founder / finance", 48),
    "econ_rto_cac": ("Require OTP or a part-payment on COD orders from the losing channel, and set CAC targets on True CAC.", "Ops lead", 48),
    "econ_rto_cost": ("Cut avoidable RTO freight: COD confirmation calls, pincode blocks, address checks.", "Ops lead", 72),
    "econ_return_quality": ("Review listing claims and the creative or offer launched 7–14 days before the return spike.", "Growth lead", 72),
    "econ_mer": ("Judge scaling on blended MER; run a hold-out or branded-search exclusion to test platform over-claiming.", "Paid media lead", 72),
    "econ_sku_spend": ("Pull spend from negative-CM2 / high-return SKUs and re-point it at hero SKUs.", "Paid media lead", 48),
    "econ_hero_share": ("Check hero SKU stock, listing and ad delivery; restore its share before adding spend elsewhere.", "Ecommerce lead", 48),
    "econ_cohort_payback": ("Cap CAC for the weak cohorts' channels and start M1 repeat flows earlier.", "Growth lead", 72),
    "econ_cohort_discount": ("Cut blanket discounting on acquisition offers; move to bundles or gifts that keep margin.", "Growth lead", 72),
    "meta_cod_quality": ("Add COD confirmation and a prepaid incentive on broad Meta audiences before scaling further.", "Paid media lead", 48),
    "pmax_margin_skew": ("Split low-margin SKUs into their own asset group or exclude them from the feed's PMax listing groups.", "Paid media lead", 72),
}

# Routing for the dashboard metrics the workbook lists, mapped to a chain/headline key.
HEADLINE = {
    "ROAS": "roas", "CPP": "cpp", "Cost": "spend", "Revenue": "roas", "Purchase": "roas", "AOV": "aov",
    "CTR": "ctr", "CPC": "cpc", "CPM": "cpm", "Clicks": "ctr", "Impressions": "cpm",
}
HEADLINE_LABEL = {"roas": "True ROAS", "cpp": "Cost per order", "spend": "Daily spend", "aov": "Order value (AOV)",
                  "ctr": "Click-through rate", "cpc": "Cost per click", "cpm": "Cost per 1,000 views (CPM)"}
GRAIN = {"roas": "channel", "aov": "channel", "cpp": "channel", "cpm": "campaign", "ctr": "campaign", "cpc": "campaign"}


def _delta(r: Run, key: str, v: float) -> str:
    if abs(v) < 0.0005 and key != "cpm":
        return "no change"
    sign = "+" if v > 0 else "−"
    if key == "roas":
        return f"{sign}{abs(v):.2f}x"
    if key == "ctr":
        return f"{sign}{abs(v) * 100:.2f} pts"
    return f"{sign}{r.fmt(abs(v))}"


def _mvr_text(r: Run, key: str, d: dict) -> dict:
    """Founder-readable reading of the mix/rate split, with the numbers."""
    label, grain = HEADLINE_LABEL[key], GRAIN[key]
    mix_d, rate_d = _delta(r, key, d["mix"]), _delta(r, key, d["rate"])
    top = d["segments"][0] if d["segments"] else None
    lines = [
        f"{label} went from {_fmt_metric(r, key, d['baseline'])} to {_fmt_metric(r, key, d['current'])} ({_delta(r, key, d['total'])}).",
        f"Moving budget between {grain}s accounts for {mix_d}. {grain.capitalize()}s doing better or worse with their own budget accounts for {rate_d}.",
        (f"The main cause is allocation: money shifted toward weaker {grain}s."
         if d["verdict"] == "mix" else
         f"The main cause is performance inside the {grain}s, not where the budget went."),
    ]
    if top and abs(top["total"]) > 0:
        lines.append(f"Biggest contributor: {_seg(top['segment'])} ({_delta(r, key, top['total'])}).")
    return {"grain": grain, "mix_display": mix_d, "rate_display": rate_d, "reading": lines[2], "explanation": lines}


def _fmt_metric(r: Run, key: str, v: float | None) -> str:
    if v is None:
        return "n/a"
    if key in ("ctr",):
        return f"{v * 100:.2f}%"
    if key == "roas":
        return f"{v:.2f}x"
    return r.fmt(v)


# --------------------------------------------------------------------------- orchestration


def run(engine: AnalyticsEngine, period: Period, fmt: Callable[[float | None], str] | None = None,
        metric: str = "ROAS", account: str = "") -> dict:
    fw = framework()
    fmt = fmt or (lambda v: "n/a" if v is None else f"{v:,.0f}")
    r = Run(engine, period, fmt)
    metric = metric if metric in fw["anomaly_routing"]["metric_routes"] else "ROAS"
    base_tot = r.agg("base")
    cur_tot = r.agg("cur")
    out = {
        "framework_version": fw["version"], "dashboard_metric": metric,
        "periods": {"current": [r.cur_start.isoformat(), r.cur_end.isoformat()],
                    "baseline": [r.base_start.isoformat(), r.base_end.isoformat()]},
    }
    if not base_tot["spend"] or not cur_tot["spend"]:
        out.update(status="insufficient_data",
                   what_moved={"headline": "No paid spend in the current or baseline period, so there is nothing to compare."},
                   fired_checks=[], ruled_out=[], not_measurable=[], verification_checklist=[], action_plan=[], funnel=[],
                   gates=[], mix_vs_rate=None, root_cause={"primary": "Not enough ad data for an RCA.", "narrowed_to": None,
                                                           "supporting_evidence": []})
        out["copy_text"] = render_text(out)
        return out

    chain = evaluate_chain(r)
    first = next((s for s in chain if s["status"] == "broken"), None)
    head_key = first["step"] if first and first["step"] in HEADLINE_LABEL else HEADLINE.get(metric, "roas")
    if head_key == "spend":
        decomp_key = "roas"
    else:
        decomp_key = head_key
    ctx = {"first_broken": first, "chain": chain,
           "headline_decomp": r.decomp(decomp_key), "headline_label": HEADLINE_LABEL.get(decomp_key, decomp_key.upper())}

    # Post-click stage is evaluated below; it becomes the first broken step only if the chain is clean.
    resp = responsible_segment(r, first["step"] if first else decomp_key)
    ctype = infer_campaign_type(resp["channel"], resp["campaign"] or "")
    platform = platform_for(resp["channel"], ctype)

    routes = fw["anomaly_routing"]["metric_routes"][metric]
    blocks = list(routes)
    if first and first["metric_block"] not in blocks:
        blocks.append(first["metric_block"])
    gates = set(fw["always_check_first"])

    fired, ruled_out, no_data, manual = [], [], [], []
    order = {s["metric_block"]: s["order"] for s in chain}
    for chk in fw["checks"]:
        cid, post = chk["check_id"], chk["origin"] == "post_click"
        is_gate = cid in gates
        if not (is_gate or post):
            if chk["platform"] not in ("All", platform) or chk["metric"] not in blocks:
                continue
        rule = chk["auto_rule_id"]
        if not rule or not chk["answerable_from"].startswith("Auto"):
            if not post and not is_gate or cid == "ALL-DQ-03":
                manual.append(chk)
            continue
        res = RULES[rule](r, chk, ctx)
        item = {**view(chk), "platform": chk["platform"], "metric": chk["metric"], "evidence": res["evidence"],
                "auto_rule_id": rule, "data": res["data"]}
        {"fired": fired, "clear": ruled_out, "no_data": no_data}[res["status"]].append(item)
        if res["status"] == "no_data" and not post and not is_gate:
            manual.append(chk)

    def sort_key(i):
        c = checks_by_id()[i["check_id"]]
        tier = 0 if i["check_id"] in gates else (2 if c["origin"] == "post_click" else 1)
        return (tier, order.get(c["metric"], 99), i["check_id"])
    fired.sort(key=sort_key)
    ruled_out.sort(key=sort_key)

    # Post-click stage
    econ_fired = [f for f in fired if checks_by_id()[f["check_id"]]["origin"] == "post_click"]
    if first is None and econ_fired:
        first = {"order": len(chain) + 1, "step": "post_click", "label": fw["post_click_stage"]["label"],
                 "metric_block": "Post-click economics", "change_pct": None, "current": None, "baseline": None,
                 "status": "broken", "format": None, "note": ""}
        ctx["first_broken"] = first
    chain_view = chain + [{"order": len(chain) + 1, "step": "post_click", "label": fw["post_click_stage"]["label"],
                           "metric_block": "Post-click economics", "current": None, "baseline": None, "change_pct": None,
                           "format": None, "threshold": None, "adverse": None,
                           "status": "broken" if econ_fired else "ok",
                           "note": f"{len(econ_fired)} post-click check(s) fired" if econ_fired else "no post-click check fired"}]
    for s in chain_view:
        s["current_text"] = _fmt_metric(r, s["step"], s["current"]) if s["current"] is not None else None
        s["baseline_text"] = _fmt_metric(r, s["step"], s["baseline"]) if s["baseline"] is not None else None
    for s in chain_view:
        s["first_broken"] = bool(first and s["step"] == first["step"])

    mvr = None
    d = ctx["headline_decomp"]
    if d:
        mvr = {"metric": HEADLINE_LABEL[decomp_key], "baseline": d["baseline"], "current": d["current"], "total_change": d["total"],
               "mix_effect": d["mix"], "rate_effect": d["rate"], "verdict": d["verdict"],
               "mix_share": _div(abs(d["mix"]), abs(d["mix"]) + abs(d["rate"])),
               "segments": [{k: (round(v, 6) if isinstance(v, float) else v) for k, v in s.items()} for s in d["segments"][:6]],
               **_mvr_text(r, decomp_key, d)}

    headline_val_cur = {"roas": cur_tot["roas"], "cpp": cur_tot["cpp"], "spend": cur_tot["daily_spend"], "aov": cur_tot["aov"],
                        "ctr": cur_tot["ctr"], "cpc": cur_tot["cpc"], "cpm": cur_tot["cpm"]}[head_key]
    headline_val_base = {"roas": base_tot["roas"], "cpp": base_tot["cpp"], "spend": base_tot["daily_spend"], "aov": base_tot["aov"],
                         "ctr": base_tot["ctr"], "cpc": base_tot["cpc"], "cpm": base_tot["cpm"]}[head_key]
    h_chg = _chg(headline_val_cur, headline_val_base)
    headline = (f"{HEADLINE_LABEL[head_key]} {_fmt_metric(r, head_key, headline_val_cur)} vs "
                f"{_fmt_metric(r, head_key, headline_val_base)} in the prior period ({_pct(h_chg)})")

    narrowed = " → ".join(x for x in (platform, ctype, resp["campaign"]) if x)
    fired_ids = [f["check_id"] for f in fired]

    # Root cause sentence
    reasons = []
    if first and first["step"] != "post_click":
        reasons.append(f"{first['label']} is the first step in the funnel that broke "
                       f"({first.get('baseline_text') or 'n/a'} → {first.get('current_text') or 'n/a'}, {_pct(first['change_pct'])}).")
    elif first:
        reasons.append("The pre-click funnel is intact; the break is in post-click economics.")
    else:
        reasons.append("No funnel step moved past its threshold.")
    lead = [f for f in fired if f["check_id"] not in gates and checks_by_id()[f["check_id"]]["origin"] == "library"
            and f["auto_rule_id"] not in ("funnel_step", "mix_rate", "concentration")]
    if lead:
        reasons.append(lead[0]["evidence"])
    elif econ_fired:
        reasons.append(econ_fired[0]["evidence"])
    if mvr:
        reasons.append(f"On {mvr['metric']}, {mvr['reading'][0].lower()}{mvr['reading'][1:]}")
    if r.partial["status"] == "fired":
        reasons.insert(0, "The latest day is part-reported and was left out of the comparison.")
    primary = " ".join(reasons)

    support = [f["evidence"] for f in fired[:6]]

    # Verification checklist
    manual_sorted = sorted(manual, key=lambda c: (0 if c["check_id"] == "ALL-DQ-03" else (1 if first and c["metric"] == first["metric_block"] else 2),
                                                  order.get(c["metric"], 99), c["check_id"]))
    checklist = [{"priority": i + 1, **view(c)} for i, c in enumerate(manual_sorted[:12])]

    # 72-hour plan
    plan, seen = [], set()
    for f in fired:
        a = ACTIONS.get(f["auto_rule_id"])
        if f["auto_rule_id"] == "mix_rate":
            a = (("Move budget back toward the campaigns and channels that return more per rupee.", "Paid media lead", 48)
                 if f["data"].get("split", {}).get("verdict") == "mix" else None)
        if not a:
            continue
        text = a[0]
        if f["auto_rule_id"] == "cpc_parts" and f["data"].get("dominant"):
            text = f"Start with {f['data']['dominant']}: it moved more than the other factor."
        if text in seen:
            continue
        seen.add(text)
        plan.append({"action": text, "because": f["evidence"], "owner": a[1], "target_hours": a[2], "check_ids": [f["check_id"]]})
    plan.sort(key=lambda p: p["target_hours"])
    plan = plan[:5]
    if checklist:
        plan.append({"action": f"Work through the {len(checklist)} platform checks below, starting with: {checklist[0]['title']}",
                     "because": "These need someone with access to your ad accounts or store, and they explain what the numbers alone can't.",
                     "owner": "Analyst", "target_hours": 48, "check_ids": [c["check_id"] for c in checklist[:3]]})
    plan.append({"action": "Re-run this RCA and see whether the first broken step has moved.",
                 "because": "A fix that worked shows up as the break moving later in the funnel or clearing.",
                 "owner": "Analyst", "target_hours": 72, "check_ids": []})
    plan.sort(key=lambda p: p["target_hours"])
    for i, p in enumerate(plan, 1):
        p["n"] = i
        p["target"] = f"Within {p['target_hours']}h"

    out.update({
        "status": "ok",
        "what_moved": {
            "account": account, "platform": platform, "campaign_type": ctype, "campaign_name": resp["campaign"],
            "metric": HEADLINE_LABEL[head_key], "headline": headline, "change_pct": h_chg,
            "date_flagged": r.cur_end.isoformat(),
            "comparison_basis": (f"{r.cur_start:%d %b}–{r.cur_end:%d %b} vs the prior {r.base_days} days "
                                 f"({r.base_start:%d %b}–{r.base_end:%d %b})"),
            "first_broken_step": ({"step": first["step"], "label": first["label"], "change_pct": first["change_pct"]}
                                  if first else None),
        },
        "funnel": chain_view,
        "gates": [{"check_id": i["check_id"], "status": s, "evidence": i["evidence"], "title": i["title"]}
                  for s, lst in (("fired", fired), ("clear", ruled_out), ("no_data", no_data))
                  for i in lst if i["check_id"] in gates]
                 + [{"check_id": c["check_id"], "status": "manual", "title": view(c)["title"],
                     "evidence": "Needs someone with access to your tag manager and analytics settings."}
                    for c in fw["checks"] if c["check_id"] == "ALL-DQ-03"],
        "root_cause": {"narrowed_to": narrowed, "primary": primary, "supporting_evidence": support},
        "fired_checks": fired,
        "mix_vs_rate": mvr,
        "ruled_out": [{"check_id": i["check_id"], "title": i["title"], "evidence": i["evidence"]} for i in ruled_out],
        "not_measurable": [{"check_id": i["check_id"], "title": i["title"], "evidence": i["evidence"]} for i in no_data],
        "verification_checklist": checklist,
        "action_plan": plan,
        "check_ids_fired": fired_ids,
        "true_cac": [{"channel": x["channel"], "platform_cpp": x["cpp"], "rto_rate": x["rto"], "true_cac": x["true_cac"],
                      "break_even_cac": x["break_even"]} for x in _true_cac_rows(r, "cur")],
    })
    out["copy_text"] = render_text(out)
    return out


def render_text(rca: dict) -> str:
    """Plain-text RCA summary for pasting into a doc or chat. Business wording only."""
    wm = rca.get("what_moved", {})
    lines = ["RCA SUMMARY", "", "WHAT MOVED"]
    if rca.get("status") != "ok":
        return "\n".join(lines + [wm.get("headline", "")])
    fb = wm.get("first_broken_step")
    lines += [wm["headline"],
              f"Where: {wm['platform']} › {wm['campaign_type']}" + (f" › {wm['campaign_name']}" if wm["campaign_name"] else ""),
              f"Compared: {wm['comparison_basis']}",
              f"First step in the funnel that broke: {fb['label'] if fb else 'none'}", "", "WHY",
              rca["root_cause"]["primary"], "", "WHAT FIRED"]
    for f in rca["fired_checks"]:
        lines.append(f"- {f['title']} ({f['check_id']}): {f['evidence']}")
    if not rca["fired_checks"]:
        lines.append("- Nothing automatic fired.")
    m = rca.get("mix_vs_rate")
    if m:
        lines += ["", "BUDGET MOVE OR PERFORMANCE CHANGE?"] + m["explanation"]
    lines += ["", f"RULED OUT: {'; '.join(i['title'] for i in rca['ruled_out']) or 'none'}"]
    if rca["not_measurable"]:
        lines.append(f"NOT CHECKABLE FROM ECOM PULSE DATA: {'; '.join(i['title'] for i in rca['not_measurable'])}")
    lines += ["", "CHECK THESE IN YOUR ACCOUNTS"]
    for c in rca["verification_checklist"]:
        lines.append(f"{c['priority']}. {c['title']} ({c['tool']})")
        lines.append(f"   Why it matters: {c['why']}")
        if c.get("look_for"):
            lines.append(f"   Look for: {c['look_for']}")
    lines += ["", "ACTION PLAN (NEXT 72 HOURS)"]
    for p in rca["action_plan"]:
        lines.append(f"{p['n']}. {p['action']}  [{p['owner']}, {p['target']}]")
        if p.get("because"):
            lines.append(f"   Because: {p['because']}")
    return "\n".join(lines)
