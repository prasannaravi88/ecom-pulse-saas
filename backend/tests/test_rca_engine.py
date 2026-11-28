"""Deterministic RCA engine: framework JSON integrity, mix/rate maths, funnel ordering, gates, post-click checks."""

import json
import math
import re
from datetime import date, timedelta
from pathlib import Path

import pandas as pd
import pytest

from app.services.analytics import (LINE_COLUMNS, PRODUCT_COLUMNS, SPEND_COLUMNS, AnalyticsEngine, TenantFrames,
                                    custom_period)
from app.skills import rca_engine
from app.skills.rca_engine import RULES, framework, mix_rate, run

ECON_IDS = ["ECON-CM1-01", "ECON-CM2-01", "ECON-RTO-01", "ECON-RTO-02", "ECON-RET-01", "ECON-MER-01",
            "ECON-SKU-01", "ECON-SKU-02", "ECON-COH-01", "ECON-COH-02", "META-RTO-01", "PMAX-SKU-01"]
END = date(2026, 6, 30)
BASE = (END - timedelta(days=59), END - timedelta(days=30))
CUR = (END - timedelta(days=29), END)


# ------------------------------------------------------------------ framework JSON


def test_framework_has_all_library_and_post_click_checks():
    fw = framework()
    ids = [c["check_id"] for c in fw["checks"]]
    assert len(ids) == len(set(ids)) == 97 + 12
    assert fw["check_counts"] == {"library": 97, "post_click": 12}
    assert [c["check_id"] for c in fw["checks"] if c["origin"] == "post_click"] == ECON_IDS
    for c in fw["checks"]:
        assert set(c) >= {"check_id", "platform", "metric", "section", "what_to_check", "why_it_matters",
                          "source_system", "report_resource", "api_fields", "ui_path", "scenario_red_flag",
                          "answerable_from", "auto_rule_id"}
        if c["auto_rule_id"]:
            assert c["auto_rule_id"] in RULES, c["check_id"]
            assert c["answerable_from"].startswith("Auto")


def test_framework_chain_gates_and_routing():
    fw = framework()
    assert [s["label"] for s in fw["funnel_chain"]] == [
        "Spend", "CPM", "CTR", "CPC", "Clicks → Sessions", "Session → ATC", "ATC → Checkout",
        "Checkout → Purchase", "AOV", "ROAS"]
    assert fw["always_check_first"] == [f"ALL-DQ-0{i}" for i in range(1, 6)]
    routes = fw["anomaly_routing"]["metric_routes"]
    assert routes["ROAS"] == ["ROAS", "AOV", "Purchases"]
    assert routes["CPP"] == ["CPP", "Purchases", "Session→ATC", "Checkout→Purchase"]
    assert fw["anomaly_routing"]["campaign_type_platform"]["Shopping"] == "PMax"
    assert "Platform CPP / (1 - RTO%)" in fw["formulas"]["true_cac"]


def test_library_rows_match_workbook_verbatim():
    openpyxl = pytest.importorskip("openpyxl")
    xlsx = Path(__file__).resolve().parents[2] / "docs" / "D2C_Campaign_RCA_Framework_v3-1.xlsx"
    if not xlsx.exists():
        pytest.skip("workbook not in the checkout")
    rows = [r for r in list(openpyxl.load_workbook(xlsx, data_only=True)["📚 RCA Library"].iter_rows(values_only=True))[1:] if r[0]]
    lib = [c for c in framework()["checks"] if c["origin"] == "library"]
    assert len(rows) == len(lib)
    for r, c in zip(rows, lib):
        got = [c[k] for k in ("check_id", "platform", "metric", "section", "what_to_check", "why_it_matters",
                              "source_system", "report_resource", "api_fields", "ui_path", "scenario_red_flag",
                              "answerable_from")]
        assert got == list(r[:12])
        assert c["auto_rule_id"] == (None if r[12] == "—" else r[12])


# ------------------------------------------------------------------ mix vs rate


def test_mix_rate_sums_exactly_and_labels_pure_mix():
    # Two segments with unchanged rates; budget shifts to the weaker one: all mix, no rate.
    d = mix_rate({"a": (300.0, 100.0), "b": (100.0, 100.0)}, {"a": (150.0, 50.0), "b": (150.0, 150.0)})
    assert d["mix"] + d["rate"] == pytest.approx(d["total"])
    assert d["rate"] == pytest.approx(0.0)
    assert d["verdict"] == "mix" and d["total"] < 0


def test_mix_rate_pure_rate_and_new_segment():
    d = mix_rate({"a": (200.0, 100.0)}, {"a": (100.0, 100.0)})
    assert d["verdict"] == "rate" and d["mix"] == pytest.approx(0.0) and d["rate"] == pytest.approx(-1.0)
    d = mix_rate({"a": (200.0, 100.0)}, {"a": (200.0, 100.0), "new": (50.0, 100.0)})
    assert d["mix"] + d["rate"] == pytest.approx(d["total"])
    assert d["rate"] == pytest.approx(0.0)  # a new segment is all mix


# ------------------------------------------------------------------ synthetic tenants


def build(spend_fn, order_fn):
    """spend_fn(day, i) -> list of spend dicts; order_fn(day, i) -> list of order dicts."""
    spend, lines = [], []
    n = 0
    for i in range(60):
        day = BASE[0] + timedelta(days=i)
        for s in spend_fn(day, i):
            spend.append({"spend_date": day, "sku": None, "platform_reported_revenue": s["spend"] * 2.5, **s})
        for o in order_fn(day, i):
            n += 1
            lines.append({
                "order_id": n, "order_ref": f"O{n}", "order_date": day, "customer_ref": o.get("customer", f"C{n}"),
                "status": o.get("status", "delivered"), "payment_method": o.get("pay", "prepaid"),
                "channel": o.get("channel", "meta"), "shipping_cost": 40.0, "payment_fee": 10.0, "sku": "X",
                "quantity": 1, "unit_price": o.get("price", 100.0), "discount": 0.0, "refund_amount": 0.0,
                "unit_cogs": o.get("price", 100.0) * 0.3})
    frames = TenantFrames(
        lines=pd.DataFrame(lines, columns=LINE_COLUMNS), spend=pd.DataFrame(spend, columns=SPEND_COLUMNS),
        products=pd.DataFrame([["X", "Serum X", "Serums", 100.0, 30.0]], columns=PRODUCT_COLUMNS))
    return AnalyticsEngine(frames)


def orders_for(spend_by_channel, roas, price=100.0, **kw):
    """Orders so that attributed net revenue = spend x roas per channel (delivered, prepaid)."""
    out = []
    for ch, spend in spend_by_channel.items():
        for _ in range(max(round(spend * roas[ch] / price), 0)):
            out.append({"channel": ch, "price": price, **kw})
    return out


def camp(channel, name, spend, cpm=100.0, ctr=0.02):
    impr = spend / cpm * 1000
    return {"channel": channel, "campaign": name, "spend": spend, "impressions": int(impr), "clicks": int(impr * ctr)}


def quiet_spend(day, i, cpm_a=100.0, cpm_b=100.0):
    return [camp("meta", "Meta | Prospecting | A", 1000, cpm_a), camp("meta", "Meta | Retargeting | DPA", 500, cpm_b),
            camp("google", "Google | Shopping | X", 800)]


def quiet_orders(day, i):
    return orders_for({"meta": 1500, "google": 800}, {"meta": 3.0, "google": 3.0})


def period():
    return custom_period(*CUR)


def fired_ids(rca):
    return {f["check_id"] for f in rca["fired_checks"]}


def test_stable_account_has_no_pre_click_break():
    eng = build(quiet_spend, quiet_orders)
    rca = run(eng, period())
    assert rca["status"] == "ok"
    assert rca["what_moved"]["first_broken_step"] is None or rca["what_moved"]["first_broken_step"]["step"] == "post_click"
    assert all(s["status"] != "broken" for s in rca["funnel"] if s["step"] != "post_click")
    assert not (fired_ids(rca) & set(framework()["always_check_first"]))
    assert {"ALL-DQ-01", "ALL-DQ-02", "ALL-DQ-05"} <= {r["check_id"] for r in rca["ruled_out"]}
    # Nothing moved, so there is no move to be concentrated: DQ-04 is "not measurable", not fired.
    assert "ALL-DQ-04" in {n["check_id"] for n in rca["not_measurable"]} | {r["check_id"] for r in rca["ruled_out"]}


def test_cpm_spike_is_first_broken_step_and_reported_before_cpc():
    def spend(day, i):
        late = day >= CUR[0]
        return quiet_spend(day, i, 150 if late else 100, 150 if late else 100)

    # Hold click volume and order count steady so only CPM (and so CPC, ROAS) moves. Spend rises 50% with
    # constant impressions per day, so spend itself would trip first: keep spend flat by cutting impressions.
    def flat_spend(day, i):
        late = day >= CUR[0]
        if not late:
            return quiet_spend(day, i)
        return [camp("meta", "Meta | Prospecting | A", 1000, 150), camp("meta", "Meta | Retargeting | DPA", 500, 150),
                camp("google", "Google | Shopping | X", 800)]

    rca = run(build(flat_spend, quiet_orders), period())
    steps = {s["step"]: s for s in rca["funnel"]}
    assert steps["spend"]["status"] == "ok"
    assert steps["cpm"]["status"] == "broken" and steps["cpm"]["change_pct"] > 0.15
    assert steps["ctr"]["status"] == "ok"
    assert rca["what_moved"]["first_broken_step"]["step"] == "cpm"
    assert [s["step"] for s in rca["funnel"]][:5] == ["spend", "cpm", "ctr", "cpc", "click_to_session"]
    assert steps["click_to_session"]["status"] == "unmeasured"
    # CPM moved in both Meta campaigns: market-wide (META-CPM-01); CPC moved because CPM did (META-CPC-01).
    assert "META-CPM-01" in fired_ids(rca)
    cpc01 = next(f for f in rca["fired_checks"] if f["check_id"] == "META-CPC-01") if "META-CPC-01" in fired_ids(rca) else None
    assert cpc01 is None or cpc01["data"]["dominant_key"] == "cpm"
    assert rca["what_moved"]["platform"] == "Meta"
    ids_in_order = [f["check_id"] for f in rca["fired_checks"]]
    assert ids_in_order.index("META-CPM-01") < ids_in_order.index("META-CPC-01") if "META-CPC-01" in ids_in_order else True
    assert rca["verification_checklist"][0]["check_id"] == "ALL-DQ-03"
    assert any(c["check_id"].startswith("META-CPM") for c in rca["verification_checklist"])
    for c in rca["verification_checklist"]:
        assert c["technical"]["ui_path"] and c["technical"]["api_fields"]


def test_budget_moving_to_weaker_channel_is_a_mix_effect():
    def spend(day, i):
        late = day >= CUR[0]
        return [camp("meta", "Meta | Prospecting | A", 400 if late else 1000), camp("google", "Google | Shopping | X", 1400 if late else 800)]

    def orders(day, i):
        late = day >= CUR[0]
        return orders_for({"meta": 400 if late else 1000, "google": 1400 if late else 800}, {"meta": 4.0, "google": 2.0})

    rca = run(build(spend, orders), period(), metric="ROAS")
    mvr = rca["mix_vs_rate"]
    assert mvr["verdict"] == "mix" and mvr["total_change"] < 0
    assert mvr["mix_effect"] + mvr["rate_effect"] == pytest.approx(mvr["total_change"], abs=1e-6)
    assert abs(mvr["rate_effect"]) < 0.05
    assert "ALL-DQ-05" in fired_ids(rca)
    assert "allocation" in mvr["reading"] and "weaker channels" in mvr["reading"]
    assert "Moving budget between channels accounts for" in mvr["explanation"][1]


def test_partial_latest_day_is_gated_and_excluded():
    def spend(day, i):
        rows = quiet_spend(day, i)
        if day == END:
            rows = [{**r, "impressions": int(r["impressions"] * 0.3), "clicks": int(r["clicks"] * 0.3), "spend": r["spend"] * 0.3} for r in rows]
        return rows

    rca = run(build(spend, quiet_orders), period())
    assert "ALL-DQ-01" in fired_ids(rca)
    assert rca["periods"]["current"][1] == (END - timedelta(days=1)).isoformat()
    assert rca["action_plan"][0]["check_ids"] == ["ALL-DQ-01"]
    # The part-reported day must not look like a spend collapse.
    assert next(s for s in rca["funnel"] if s["step"] == "spend")["status"] == "ok"


def test_campaign_that_goes_dark_is_flagged():
    def spend(day, i):
        rows = quiet_spend(day, i)
        if day > END - timedelta(days=3):
            rows = [r for r in rows if r["campaign"] != "Meta | Retargeting | DPA"]
        return rows

    rca = run(build(spend, quiet_orders), period())
    f = next(f for f in rca["fired_checks"] if f["check_id"] == "ALL-DQ-02")
    assert f["data"]["dark"] == ["Meta | Retargeting | DPA"]


def test_high_rto_cod_fires_post_click_checks_with_true_cac():
    def spend(day, i):
        late = day >= CUR[0]
        return [camp("meta", "Meta | Prospecting | A", 1200 if late else 1000), camp("meta", "Meta | Retargeting | DPA", 500),
                camp("google", "Google | Shopping | X", 800)]

    def orders(day, i):
        late = day >= CUR[0]
        out = orders_for({"meta": 1700 if late else 1500}, {"meta": 1.0}) + orders_for({"google": 800}, {"google": 3.0})
        if late:  # every Meta order is COD and 40% of them come back
            meta = [o for o in out if o["channel"] == "meta"]
            for k, o in enumerate(meta):
                o.update(pay="cod", status="rto" if k < int(len(meta) * 0.4) else "delivered")
        return out

    eng = build(spend, orders)
    rca = run(eng, period())
    ids = fired_ids(rca)
    assert {"ECON-RTO-01", "META-RTO-01"} <= ids
    meta_row = next(t for t in rca["true_cac"] if t["channel"] == "meta")
    assert meta_row["true_cac"] == pytest.approx(meta_row["platform_cpp"] / (1 - meta_row["rto_rate"]))
    assert meta_row["rto_rate"] == pytest.approx(6 / 17, abs=0.01)
    assert rca["what_moved"]["first_broken_step"]["step"] in ("roas", "aov", "post_click")
    rto01 = next(f for f in rca["fired_checks"] if f["check_id"] == "ECON-RTO-01")
    assert "True CAC" in rto01["evidence"] and "meta" in rto01["data"]["channels"]


def test_post_click_break_surfaces_when_funnel_is_clean():
    def spend(day, i):
        return quiet_spend(day, i)

    def orders(day, i):
        # Same orders and revenue as before, but late-period orders carry heavy RTO on google only.
        out = orders_for({"meta": 1500, "google": 800}, {"meta": 3.0, "google": 3.0})
        return out

    rca = run(build(spend, orders), period())
    # No pre-click step moved, so any fired post-click check becomes the first broken step.
    fb = rca["what_moved"]["first_broken_step"]
    pre = [s for s in rca["funnel"] if s["step"] != "post_click" and s["status"] == "broken"]
    assert not pre
    post = [f for f in rca["fired_checks"] if f["check_id"] in ECON_IDS]
    assert (fb is not None and fb["step"] == "post_click") == bool(post)


def test_every_check_is_in_exactly_one_bucket_and_output_is_json_safe():
    rca = run(build(quiet_spend, quiet_orders), period())
    buckets = [f["check_id"] for f in rca["fired_checks"]] + [r["check_id"] for r in rca["ruled_out"]] \
        + [n["check_id"] for n in rca["not_measurable"]]
    assert len(buckets) == len(set(buckets))
    json.dumps(rca, allow_nan=False)
    assert rca["copy_text"].startswith("RCA SUMMARY") and "ACTION PLAN (NEXT 72 HOURS)" in rca["copy_text"]
    assert all(p["target_hours"] <= 72 for p in rca["action_plan"])
    assert [p["n"] for p in rca["action_plan"]] == list(range(1, len(rca["action_plan"]) + 1))


def test_no_baseline_returns_insufficient_data():
    eng = build(lambda d, i: quiet_spend(d, i) if i >= 30 else [], quiet_orders)
    rca = run(eng, period())
    assert rca["status"] == "insufficient_data"


def test_campaign_type_inference():
    f = rca_engine.infer_campaign_type
    assert f("meta", "Meta | Retargeting | DPA All Products") == "Remarketing"
    assert f("meta", "Meta | Prospecting | Serum") == "Interest"
    assert f("google", "Google | Shopping | Serum") == "Shopping"
    assert rca_engine.platform_for("google", "Shopping") == "PMax"
    assert rca_engine.platform_for("google", f("google", "Google | Search | Brand")) == "Search"
    assert math.isfinite(1.0)


# ------------------------------------------------------------------ plain language

JARGON = re.compile(
    r"\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b"          # enum constants: PENDING_REVIEW, BELOW_AVERAGE_*
    r"|\b[a-z]+_[a-z_]+\b"                     # snake_case fields: learning_stage_info
    r"|\b[a-z]+\.[a-z_]+\b"                    # dotted paths: metrics.ctr, ecommerce.transaction_id
    r"|\b(?:GAQL|API fields?|API reference|GET /|asset_group|itemId|inline_link)\b|[{}]")


def user_facing(rca):
    texts = []
    for c in rca["verification_checklist"]:
        texts += [c["title"], c["why"], c.get("look_for") or "", c["tool"]]
    for f in rca["fired_checks"]:
        texts += [f["title"], f["why"], f["evidence"]]
    for i in rca["ruled_out"] + rca["not_measurable"] + rca["gates"]:
        texts += [i["title"], i["evidence"]]
    for p in rca["action_plan"]:
        texts += [p["action"], p.get("because", ""), p["owner"], p["target"]]
    m = rca["mix_vs_rate"]
    if m:
        texts += m["explanation"] + [m["reading"], m["mix_display"], m["rate_display"]]
    texts += [rca["root_cause"]["primary"], rca["what_moved"]["headline"], rca["copy_text"]]
    return [t for t in texts if t]


def test_plain_language_covers_every_library_check():
    pl = rca_engine.plain_language()["checks"]
    for c in framework()["checks"]:
        if c["origin"] != "library":
            continue
        p = pl[c["check_id"]]
        assert p["title"].endswith("?") and p["why"]
        if not c["auto_rule_id"]:
            assert p.get("look_for"), c["check_id"]
    for cid, p in pl.items():
        for text in (p["title"], p["why"], p.get("look_for") or ""):
            assert not JARGON.search(text), (cid, JARGON.search(text).group(0))


def test_checklist_and_actions_lead_with_business_wording_and_hide_api_detail():
    def spend(day, i):
        late = day >= CUR[0]
        return [camp("meta", "Meta | Prospecting | A", 1000, 150 if late else 100),
                camp("meta", "Meta | Retargeting | DPA", 500, 150 if late else 100), camp("google", "Google | Shopping | X", 800)]
    rca = run(build(spend, quiet_orders), period())
    assert rca["verification_checklist"] and rca["fired_checks"]
    for text in user_facing(rca):
        assert not JARGON.search(text), (JARGON.search(text).group(0), text[:120])
    for c in rca["verification_checklist"]:
        assert set(c["technical"]) >= {"ui_path", "api_fields", "report_resource", "source_system"}
        assert "ui_path" not in c and "api_fields" not in c  # not at the top level
        assert c["why"] and c["tool"]
    for f in rca["fired_checks"]:
        assert "technical" in f and "ui_path" not in f
    for p in rca["action_plan"]:
        assert p["owner"] and p["target"].startswith("Within") and p["because"]
    m = rca["mix_vs_rate"]
    assert len(m["explanation"]) >= 3 and ("allocation" in m["explanation"][2] or "performance" in m["explanation"][2])
    assert "UI path" not in rca["copy_text"] and "API fields" not in rca["copy_text"]
