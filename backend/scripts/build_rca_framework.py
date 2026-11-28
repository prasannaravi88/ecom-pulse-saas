"""Regenerate backend/app/skills/d2c_rca_framework.json from the RCA workbook.

    python3 backend/scripts/build_rca_framework.py [path/to/D2C_Campaign_RCA_Framework_v3-1.xlsx]

Reads every row of the "📚 RCA Library" sheet verbatim (IDs and all text columns), the Always Check First,
Anomaly Routing, API Versions and RCA Summary sheets, then appends the 12 post-click D2C checks defined
below. Needs openpyxl; the running app only reads the JSON.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_XLSX = ROOT / "docs" / "D2C_Campaign_RCA_Framework_v3-1.xlsx"
OUT = ROOT / "backend" / "app" / "skills" / "d2c_rca_framework.json"

LIB_COLUMNS = {
    "Check ID": "check_id", "Platform": "platform", "Metric": "metric", "Section": "section",
    "What to Check": "what_to_check", "Why It Matters": "why_it_matters", "Source System": "source_system",
    "Report / Resource": "report_resource", "API Fields": "api_fields", "UI Path": "ui_path",
    "Scenario / Red Flag": "scenario_red_flag", "Answerable From": "answerable_from",
    "Auto Rule ID": "auto_rule_id",
}

# (id, platform, metric block, section, what, why, resource, api fields, ui path, red flag, answerable, rule)
_SRC = "Ecom Pulse tenant database"
ECON = [
    ("ECON-CM1-01", "All", "Contribution Margin (CM1)", "Unit economics",
     "Did COGS, packaging, or shipping/COD fee per order creep up?",
     "CM1 is what each order keeps before ad spend. A slide here shrinks every downstream margin regardless of ROAS.",
     "GET /api/metrics/overview", "cm1_pct, cogs, gross_revenue, orders, aov (current vs previous period)",
     "Ecom Pulse > Overview > KPI strip",
     "CM1 % drops >300 bps while Gross AOV is flat", "Auto — order/SKU data", "econ_cm1"),
    ("ECON-CM2-01", "All", "Contribution Margin (CM2)", "Unit economics",
     "Is CM2 negative despite healthy Platform ROAS (>2.5x)?",
     "Platform ROAS counts orders that later come back as RTO or refund and ignores shipping and fees, so it can look healthy while contribution is negative.",
     "GET /api/metrics/overview; GET /api/metrics/channels",
     "cm2, cm2_pct, ad_spend, refunds_rto, platform_roas, true_roas",
     "Ecom Pulse > Overview > Waterfall",
     "Platform ROAS > target, but CM2 < 0 after ad spend + RTO/returns", "Auto — P&L waterfall", "econ_cm2"),
    ("ECON-RTO-01", "All", "RTO & COD Drag", "Returns and COD",
     "Did COD share or COD RTO rate spike by campaign/SKU/region?",
     "Platforms count a purchase at checkout. An order that is refused at the door still cost the click, the shipping and the fees.",
     "GET /api/metrics/payment-mix; GET /api/metrics/channels",
     "payment_method, rto_rate, order_share, spend, orders; True CAC = Platform CPP / (1 - RTO%)",
     "Ecom Pulse > Overview > COD vs prepaid",
     "True CAC = Platform CPP / (1 - RTO%) exceeds break-even CAC (CM1 per delivered order)",
     "Auto — order payment/status data", "econ_rto_cac"),
    ("ECON-RTO-02", "All", "RTO Cost Leakage", "Returns and COD",
     "Are reverse logistics + repackaging fees eroding net margin?",
     "RTO revenue is reversed but forward and reverse freight stay on the P&L.",
     "GET /api/metrics/payment-mix", "rto_orders, rto_logistics_cost, net_revenue",
     "Ecom Pulse > Overview > COD vs prepaid",
     "RTO orders × (forward + reverse shipping) > 8% of net revenue", "Auto — order status data",
     "econ_rto_cost"),
    ("ECON-RET-01", "All", "Refund / Return Quality", "Returns and COD",
     "Did post-delivery returns spike on a specific campaign or SKU?",
     "A return spike after a creative or offer change usually means the ad promised something the product did not deliver.",
     "GET /api/metrics/skus", "sku, return_rate, refunds_rto, orders",
     "Ecom Pulse > SKU guardrails",
     "Return rate >1.5x baseline median 7–14 days after a creative/offer shift", "Auto — order/SKU data",
     "econ_return_quality"),
    ("ECON-MER-01", "All", "Blended Efficiency (MER)", "Blended efficiency",
     "Is platform-claimed ROAS diverging from blended MER?",
     "Platforms can keep claiming credit (view-through, brand cannibalization) while total revenue per ad rupee falls.",
     "GET /api/metrics/overview; GET /api/metrics/channels",
     "blended_mer, platform_roas, ad_spend, net_revenue",
     "Ecom Pulse > Overview > KPI strip",
     "Platform ROAS flat/up while MER (Net Revenue / Total Ad Spend) falls >15% (view-through / brand cannibalization)",
     "Auto — daily spend & order data", "econ_mer"),
    ("ECON-SKU-01", "All", "SKU Margin Guardrail", "SKU economics",
     "Is ad spend scaling into low-margin or high-RTO SKUs?",
     "Spend that lands on negative-CM2 or high-return SKUs buys revenue that does not stay.",
     "GET /api/metrics/skus", "sku, ad_spend, cm2, return_rate, segment",
     "Ecom Pulse > SKU guardrails",
     ">25% of spend driving SKUs with CM2 < 0 or RTO > 25%", "Auto — SKU guardrail table", "econ_sku_spend"),
    ("ECON-SKU-02", "All", "Hero SKU Stockout / Pacing", "SKU economics",
     "Did a high-CM2 hero SKU lose share to low-margin fillers?",
     "A hero SKU that stops converting (stockout, listing change, pacing) moves the mix toward lower-margin products.",
     "GET /api/metrics/skus", "sku, orders, ad_spend, segment",
     "Ecom Pulse > SKU guardrails",
     "Hero SKU share of orders drops >20% while spend stays constant", "Auto — SKU guardrail table",
     "econ_hero_share"),
    ("ECON-COH-01", "All", "Cohort Payback (M0–M6)", "Cohorts and retention",
     "Are recent acquisition cohorts failing to pay back CAC on schedule?",
     "Slow payback ties up cash and means today's CAC is not covered by what the cohort returns.",
     "GET /api/cohorts", "cohort_month, size, cac, cells[].ltv_net_revenue, cells[].retention",
     "Ecom Pulse > Cohorts",
     "M1/M2 cumulative CM1 < 60% of True CAC (payback stretching past 6 months)", "Auto — cohort matrix",
     "econ_cohort_payback"),
    ("ECON-COH-02", "All", "Discount-Driven One-Timers", "Cohorts and retention",
     "Did heavy discounting lift M0 volume but kill M1 repeat rate?",
     "Discount-led acquisition fills M0 with buyers who do not come back.",
     "GET /api/cohorts", "cohort_month, cells[].retention, order discount / gross by cohort month",
     "Ecom Pulse > Cohorts",
     "M0 discount >20% paired with M1 retention < 0.7x historical cohort median",
     "Auto — cohort + order data", "econ_cohort_discount"),
    ("META-RTO-01", "Meta", "Meta Audience / COD Quality", "Returns and COD",
     "Is broad/Advantage+ scaling driving high-RTO COD impulse orders?",
     "Broad audiences scaled quickly tend to bring impulse COD orders that get refused on delivery. Platform CPP hides that.",
     "GET /api/metrics/channels; GET /api/metrics/payment-mix",
     "channel=meta: spend, orders, cod orders, rto_rate; True CAC = Platform CPP / (1 - RTO%)",
     "Ecom Pulse > Overview > Channels; Meta Ads Manager > Ad sets > Breakdown by campaign",
     "COD share >65% and RTO >25% on scaling Advantage+ or Interest ad sets", "Auto — campaign + order join",
     "meta_cod_quality"),
    ("PMAX-SKU-01", "PMax", "PMax Feed Margin Skew", "SKU economics",
     "Is PMax pushing low-margin / high-return items to hit top-line ROAS?",
     "Performance Max optimises conversion value, not margin, so it drifts toward whatever sells easiest in the feed.",
     "GET /api/metrics/skus; Google-attributed order lines joined to products",
     "channel=google: net revenue by sku, price, unit_cogs",
     "Ecom Pulse > SKU guardrails; Google Ads > Campaign > Listing groups",
     "PMax conversion value holds, but SKU mix shifts to <35% gross-margin items",
     "Auto — campaign + SKU join", "pmax_margin_skew"),
]

FUNNEL_CHAIN = [
    # step, label, library metric block, how it's measured, adverse direction, relative threshold
    ("spend", "Spend", "Spend", "daily_avg_spend", "either", 0.25),
    ("cpm", "CPM", "CPM", "spend / impressions x 1000", "up", 0.15),
    ("ctr", "CTR", "CTR", "clicks / impressions", "down", 0.10),
    ("cpc", "CPC", "CPC", "spend / clicks", "up", 0.15),
    ("click_to_session", "Clicks → Sessions", "Clicks→Sessions", "needs GA4 sessions", "down", 0.10),
    ("session_to_atc", "Session → ATC", "Session→ATC", "needs GA4 sessions and add_to_cart", "down", 0.10),
    ("atc_to_checkout", "ATC → Checkout", "ATC→Checkout", "needs GA4 begin_checkout", "down", 0.10),
    ("checkout_to_purchase", "Checkout → Purchase", "Checkout→Purchase", "needs GA4 checkout funnel", "down", 0.10),
    ("aov", "AOV", "AOV", "attributed net revenue / attributed orders", "down", 0.08),
    ("roas", "ROAS", "ROAS", "True ROAS = attributed net revenue / ad spend", "down", 0.10),
]
UNMEASURED = {"click_to_session", "session_to_atc", "atc_to_checkout", "checkout_to_purchase"}


def rows(ws, header_row=1):
    data = list(ws.iter_rows(values_only=True))
    return data[header_row:]


def main() -> None:
    xlsx = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_XLSX
    wb = openpyxl.load_workbook(xlsx, data_only=True)
    names = {n.split(" ", 1)[-1] if not n.isascii() else n: n for n in wb.sheetnames}

    lib_ws = wb[names["RCA Library"]]
    lib_rows = list(lib_ws.iter_rows(values_only=True))
    header = lib_rows[0]
    keys = [LIB_COLUMNS[h] for h in header]
    checks = []
    for r in lib_rows[1:]:
        if not r[0]:
            continue
        rec = dict(zip(keys, r))
        if rec["auto_rule_id"] in (None, "—"):
            rec["auto_rule_id"] = None  # the workbook uses an em dash for "no auto rule"
        rec["origin"] = "library"
        checks.append(rec)
    for (cid, plat, metric, section, what, why, res, fields, ui, flag, ans, rule) in ECON:
        checks.append({
            "check_id": cid, "platform": plat, "metric": metric, "section": section, "what_to_check": what,
            "why_it_matters": why, "source_system": _SRC, "report_resource": res, "api_fields": fields,
            "ui_path": ui, "scenario_red_flag": flag, "answerable_from": ans, "auto_rule_id": rule,
            "origin": "post_click",
        })
    ids = [c["check_id"] for c in checks]
    assert len(ids) == len(set(ids)), "duplicate check ids"

    gates = [r[0] for r in rows(wb[names["Always Check First"]], 3) if r[0] and str(r[0]).startswith("ALL-DQ")]

    routing_ws = list(wb[names["Anomaly Routing"]].iter_rows(values_only=True))
    metric_routes, type_platform, mode = {}, {}, None
    for r in routing_ws[2:]:
        if not r[0]:
            continue
        if r[0] == "Dashboard metric":
            mode = "metric"
            continue
        if r[0] == "campaign_type value in Raw":
            mode = "type"
            continue
        if mode == "metric":
            metric_routes[r[0]] = [b.strip() for b in r[1].split("+")]
        elif mode == "type":
            type_platform[r[0]] = r[1]

    api_versions = {r[0]: r[1] for r in list(wb[names["API Versions"]].iter_rows(values_only=True))[3:] if r[0]}

    summary_ws = list(wb[names["RCA Summary"]].iter_rows(values_only=True))
    labels = [r[1] for r in summary_ws if isinstance(r[1], str)]
    sections = [x for x in labels if x.isupper()]
    summary_fields = [x for x in labels if not x.isupper() and not x.startswith(("RCA Summary", "Fill this", "Action", "#"))]

    doc = {
        "version": "v3-1+econ",
        "source": {"file": xlsx.name, "sheets": wb.sheetnames,
                   "note": "Library rows are verbatim. auto_rule_id is null where the workbook shows an em dash."},
        "check_counts": {"library": sum(c["origin"] == "library" for c in checks),
                         "post_click": sum(c["origin"] == "post_click" for c in checks)},
        "funnel_chain": [
            {"order": i + 1, "step": s, "label": lab, "metric_block": blk, "measure": how,
             "adverse": adv, "threshold": thr, "measurable": s not in UNMEASURED}
            for i, (s, lab, blk, how, adv, thr) in enumerate(FUNNEL_CHAIN)
        ],
        "post_click_stage": {"step": "post_click", "label": "Post-click economics",
                             "note": "Evaluated after ROAS. Becomes the first broken step only when no pre-click step broke."},
        "always_check_first": gates,
        "anomaly_routing": {"metric_routes": metric_routes, "campaign_type_platform": type_platform},
        "formulas": {
            "true_cac": "Platform CPP / (1 - RTO%)",
            "break_even_cac": "CM1 / delivered orders",
            "true_roas": "Net Revenue / Attributed Ad Spend",
            "blended_mer": "Net Revenue / Total Ad Spend",
            "mix_rate": "mix = sum((share1 - share0) * rate0); rate = sum(share1 * (rate1 - rate0)); mix + rate = total change",
        },
        "rca_summary_template": {"sections": sections, "fields": summary_fields,
                                 "action_plan_columns": ["#", "Action", "Owner", "Target date"]},
        "api_versions": api_versions,
        "checks": checks,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(doc, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"wrote {OUT.relative_to(ROOT)}: {len(checks)} checks, gates={gates}")
    print("routes:", len(metric_routes), "types:", len(type_platform))


if __name__ == "__main__":
    main()
