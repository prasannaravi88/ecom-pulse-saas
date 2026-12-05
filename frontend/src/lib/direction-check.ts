import { formatMoney, formatPct, formatRatio, type Currency } from "@/lib/format";

/* ───────────────────────── Focus choices ───────────────────────── */

export type Focus = "profit" | "cod" | "efficiency" | "scaling";

export const FOCUS_OPTIONS: { id: Focus; label: string; hint: string }[] = [
  { id: "profit", label: "Profit feels tight, even though ROAS looks fine", hint: "Margin after returns, shipping and ads" },
  { id: "cod", label: "COD and returns are hurting cash", hint: "Orders that ship, cost money, and never get paid for" },
  { id: "efficiency", label: "Ad efficiency has slipped", hint: "Same spend, fewer or costlier orders" },
  { id: "scaling", label: "Scaling spend isn't paying back", hint: "More budget, but profit isn't following" },
];

/* ───────────────────────── Inputs ───────────────────────── */

export const FIELD_KEYS = [
  "aov",
  "sales",
  "discounts",
  "adSpend",
  "platformRoas",
  "cpp",
  "rto",
  "codShare",
  "refunds",
  "cogsPct",
  "shipping",
  "feesPct",
  "prevAdSpend",
  "prevOrders",
  "prevSales",
] as const;
export type FieldKey = (typeof FIELD_KEYS)[number];
export type Inputs = Record<FieldKey, string>;

export const EMPTY_INPUTS: Inputs = Object.fromEntries(FIELD_KEYS.map((k) => [k, ""])) as Inputs;

/** Illustrative numbers only, so the page can be tried without real data. */
export const EXAMPLE_INPUTS: Inputs = {
  aov: "1350",
  sales: "3240000",
  discounts: "290000",
  adSpend: "880000",
  platformRoas: "3.4",
  cpp: "",
  rto: "22",
  codShare: "58",
  refunds: "65000",
  cogsPct: "34",
  shipping: "85",
  feesPct: "2",
  prevAdSpend: "700000",
  prevOrders: "2150",
  prevSales: "2980000",
};

type Kind = "count" | "money" | "pct" | "ratio";
const KIND: Record<FieldKey, Kind> = {
  aov: "money",
  sales: "money",
  discounts: "money",
  adSpend: "money",
  platformRoas: "ratio",
  cpp: "money",
  rto: "pct",
  codShare: "pct",
  refunds: "money",
  cogsPct: "pct",
  shipping: "money",
  feesPct: "pct",
  prevAdSpend: "money",
  prevOrders: "count",
  prevSales: "money",
};
const MUST_BE_POSITIVE: FieldKey[] = ["aov", "sales", "adSpend", "prevAdSpend", "prevOrders", "prevSales", "platformRoas", "cpp"];

export function readField(key: FieldKey, raw: string): { value?: number; error?: string } {
  const text = raw.trim();
  if (!text) return {};
  const n = Number(text.replace(/[,₹$\s]/g, ""));
  if (!Number.isFinite(n)) return { error: "Numbers only, please." };
  if (n < 0) return { error: "This can't be negative." };
  if (MUST_BE_POSITIVE.includes(key) && n === 0) return { error: "Needs to be more than zero." };
  if (KIND[key] === "pct" && n > 100) return { error: "Use a percentage from 0 to 100." };
  if (key === "rto" && n >= 100) return { error: "Use a number below 100." };
  return { value: n };
}

export type Parsed = { v: Partial<Record<FieldKey, number>>; errors: Partial<Record<FieldKey, string>> };

export function parseInputs(inputs: Inputs): Parsed {
  const v: Parsed["v"] = {};
  const errors: Parsed["errors"] = {};
  for (const key of FIELD_KEYS) {
    const r = readField(key, inputs[key]);
    if (r.error) errors[key] = r.error;
    else if (r.value !== undefined) v[key] = r.value;
  }
  return { v, errors };
}

/* ───────────────────────── Maths ───────────────────────── */

export type Metrics = {
  orders: number;
  sales: number;
  discounts: number;
  adSpend: number;
  afterDiscount: number;
  refunds: number;
  rto?: number;
  codShare?: number;
  delivered: number;
  net: number;
  orderedRoas: number;
  deliveredRoas: number;
  platformRoas?: number;
  platformDeliveredRoas?: number;
  blendedCpp: number;
  cpp: number;
  trueCac?: number;
  wastedAd?: number;
  returnShippingWaste?: number;
  cm1?: number;
  cm1Pct?: number;
  cm2?: number;
  cm2Pct?: number;
  feesKnown: boolean;
  preAd?: number;
  preAdMargin?: number;
  preAdPerDelivered?: number;
  breakEvenRoas?: number;
  breakEvenPlatformRoas?: number;
  codRtoCeiling?: number;
  prev?: {
    cpp: number;
    cppChange: number;
    salesRoas?: number;
    salesRoasNow: number;
    extraSpend?: number;
    extraOrders?: number;
    marginalCpp?: number;
  };
  has: { rto: boolean; cogs: boolean; shipping: boolean; cod: boolean; prev: boolean; cpp: boolean };
};

export function compute(v: Parsed["v"]): Metrics | null {
  const { aov, sales, adSpend } = v;
  if (!aov || !sales || !adSpend) return null;
  const orders = sales / aov;
  const discounts = v.discounts ?? 0;
  const refunds = v.refunds ?? 0;
  const afterDiscount = Math.max(sales - discounts, 0);
  const r = v.rto !== undefined ? v.rto / 100 : undefined;
  const rEff = r ?? 0;

  const delivered = afterDiscount * (1 - rEff);
  const net = Math.max(delivered - refunds, 0);
  const refundShare = delivered > 0 ? Math.min(refunds / delivered, 1) : 0;

  const blendedCpp = adSpend / orders;
  const cpp = v.cpp ?? blendedCpp;
  const m: Metrics = {
    orders,
    sales,
    discounts,
    adSpend,
    afterDiscount,
    refunds,
    rto: r,
    codShare: v.codShare !== undefined ? v.codShare / 100 : undefined,
    delivered,
    net,
    orderedRoas: afterDiscount / adSpend,
    deliveredRoas: net / adSpend,
    platformRoas: v.platformRoas,
    platformDeliveredRoas: v.platformRoas !== undefined ? v.platformRoas * (1 - rEff) * (1 - refundShare) : undefined,
    blendedCpp,
    cpp,
    feesKnown: v.feesPct !== undefined,
    has: {
      rto: r !== undefined,
      cogs: v.cogsPct !== undefined,
      shipping: v.shipping !== undefined,
      cod: v.codShare !== undefined,
      prev: false,
      cpp: v.cpp !== undefined,
    },
  };

  if (r !== undefined) {
    m.trueCac = cpp / (1 - r);
    m.wastedAd = adSpend * r;
    if (v.shipping !== undefined) m.returnShippingWaste = v.shipping * orders * r * 2;
  }

  if (m.codShare !== undefined && r !== undefined && m.codShare > 0 && m.codShare < 1) {
    m.codRtoCeiling = Math.min(1, r / m.codShare);
  }

  if (v.cogsPct !== undefined) {
    m.cm1 = net - (v.cogsPct / 100) * delivered;
    m.cm1Pct = net > 0 ? m.cm1 / net : undefined;
    if (v.shipping !== undefined) {
      const shippingTotal = v.shipping * orders * (1 + rEff);
      const fees = ((v.feesPct ?? 0) / 100) * delivered;
      const preAd = m.cm1 - shippingTotal - fees;
      m.preAd = preAd;
      m.preAdMargin = net > 0 ? preAd / net : undefined;
      const deliveredOrders = orders * (1 - rEff);
      m.preAdPerDelivered = deliveredOrders > 0 ? preAd / deliveredOrders : undefined;
      m.cm2 = preAd - adSpend;
      m.cm2Pct = net > 0 ? m.cm2 / net : undefined;
      if (m.preAdMargin && m.preAdMargin > 0) {
        m.breakEvenRoas = 1 / m.preAdMargin;
        m.breakEvenPlatformRoas = m.breakEvenRoas / ((1 - rEff) * (1 - refundShare) || 1);
      }
    }
  }

  if (v.prevAdSpend !== undefined && v.prevOrders !== undefined) {
    const prevCpp = v.prevAdSpend / v.prevOrders;
    const extraSpend = adSpend - v.prevAdSpend;
    const extraOrders = orders - v.prevOrders;
    m.has.prev = true;
    m.prev = {
      cpp: prevCpp,
      cppChange: blendedCpp / prevCpp - 1,
      salesRoas: v.prevSales !== undefined ? v.prevSales / v.prevAdSpend : undefined,
      salesRoasNow: sales / adSpend,
      extraSpend,
      extraOrders,
      marginalCpp: extraSpend > 0 && extraOrders > 0 ? extraSpend / extraOrders : undefined,
    };
  }
  return m;
}

/* ───────────────────────── Copy ───────────────────────── */

export type Read = {
  id: string;
  focus: Focus[];
  tone: "watch" | "fine" | "context";
  title: string;
  body: string;
  math?: string;
};

const ALL: Focus[] = ["profit", "cod", "efficiency", "scaling"];

function fmt(currency: Currency) {
  return {
    big: (n: number) => formatMoney(n, currency, true),
    per: (n: number) => formatMoney(n, currency, false),
    pct: (n: number, d = 0) => formatPct(n, d),
    x: (n: number) => formatRatio(n),
    unit: currency === "INR" ? "rupee" : "dollar",
  };
}

export function buildReads(m: Metrics, focus: Focus, currency: Currency): Read[] {
  const f = fmt(currency);
  const reads: Read[] = [];
  const r = m.rto;

  // 1. Ads manager vs. what arrives
  if (m.platformRoas !== undefined && m.platformDeliveredRoas !== undefined) {
    const gap = 1 - m.platformDeliveredRoas / m.platformRoas;
    reads.push({
      id: "ads-vs-delivered",
      focus: ["profit", "efficiency", "cod"],
      tone: gap > 0.15 ? "watch" : "fine",
      title: "What your ads manager shows vs. what arrives",
      body: m.has.rto
        ? `Your ads manager shows ${f.x(m.platformRoas)}. After ${f.pct(r ?? 0)} of orders come back${m.refunds > 0 ? " and refunds are taken out" : ""}, that is closer to ${f.x(m.platformDeliveredRoas)} on orders that were delivered and kept.`
        : `Your ads manager shows ${f.x(m.platformRoas)}. Without a return rate we can't say how much of that survives delivery, so add it for a fairer number.`,
      math: "Delivered ROAS ≈ ads-manager ROAS × (1 − return rate) × (1 − refund share)",
    });
  } else {
    reads.push({
      id: "ads-vs-delivered",
      focus: ["profit", "efficiency", "cod"],
      tone: m.deliveredRoas < m.orderedRoas * 0.85 ? "watch" : "context",
      title: "What you spent vs. what arrives",
      body: `You spent ${f.big(m.adSpend)} and booked ${f.big(m.afterDiscount)} of orders after discounts (${f.x(m.orderedRoas)}). After returns and refunds, ${f.big(m.net)} is left, which is ${f.x(m.deliveredRoas)} per ${f.unit} of ads.`,
      math: "Delivered ROAS = ((sales − discounts) × (1 − return rate) − refunds) ÷ ad spend",
    });
  }

  // 2. True CAC
  if (m.trueCac !== undefined && r !== undefined) {
    const uplift = m.trueCac / m.cpp - 1;
    reads.push({
      id: "true-cac",
      focus: ALL,
      tone: r >= 0.1 ? "watch" : "fine",
      title: "What it costs to win an order",
      body: `Your ads manager counts ${f.per(m.cpp)} per purchase${m.has.cpp ? "" : " (ad spend ÷ all orders)"}. If ${f.pct(r)} of orders never arrive, you pay ${f.per(m.trueCac)} for each one that does. That is ${Math.round(uplift * 100)}% more.`,
      math: `True CAC = cost per purchase ÷ (1 − return rate) = ${f.per(m.cpp)} ÷ ${(1 - r).toFixed(2)}`,
    });
  }

  // 3. Margin
  if (m.cm1 !== undefined) {
    if (m.cm2 !== undefined && m.cm2Pct !== undefined && m.cm1Pct !== undefined) {
      const tone: Read["tone"] = m.cm2 < 0 || m.cm2Pct < 0.1 ? "watch" : "fine";
      const tail =
        m.cm2 < 0
          ? " Ads are costing more than these orders earn."
          : m.cm2Pct < 0.1
            ? " That is thin. A bad week of returns would leave little room."
            : "";
      reads.push({
        id: "margin",
        focus: ["profit", "scaling", "efficiency"],
        tone,
        title: "What's left after product, shipping and ads",
        body: `After product cost, CM1 is ${f.big(m.cm1)}, ${f.pct(m.cm1Pct, 1)} of delivered revenue. After shipping out and back, fees and ads, CM2 is ${f.big(m.cm2)}, ${f.pct(m.cm2Pct, 1)}.${tail}${m.feesKnown ? "" : " Payment and COD fees weren't entered, so real CM2 is a little lower."}`,
        math: "CM1 = delivered revenue − product cost. CM2 = CM1 − shipping (out and back) − fees − ad spend",
      });
    } else {
      reads.push({
        id: "margin",
        focus: ["profit", "scaling"],
        tone: "context",
        title: "What's left after product cost",
        body: `CM1 is ${f.big(m.cm1)}, ${m.cm1Pct !== undefined ? f.pct(m.cm1Pct, 1) : "—"} of delivered revenue. Add shipping cost per order to get to CM2, which is the number that includes ads.`,
      });
    }
  }

  // 4. Break-even
  if (m.preAdMargin !== undefined) {
    if (m.breakEvenRoas !== undefined) {
      const short = m.deliveredRoas < m.breakEvenRoas;
      reads.push({
        id: "break-even",
        focus: ["profit", "efficiency", "scaling"],
        tone: short ? "watch" : "fine",
        title: "The ROAS you need just to break even",
        body: `Before ads, you keep ${f.pct(m.preAdMargin, 1)} of delivered revenue. So delivered ROAS has to be at least ${f.x(m.breakEvenRoas)}; you're at ${f.x(m.deliveredRoas)}.${m.breakEvenPlatformRoas !== undefined && m.platformRoas !== undefined ? ` In ads-manager terms that is about ${f.x(m.breakEvenPlatformRoas)}, against the ${f.x(m.platformRoas)} you see.` : ""}`,
        math: "Break-even delivered ROAS = 1 ÷ (margin before ads, as a share of delivered revenue)",
      });
    } else {
      reads.push({
        id: "break-even",
        focus: ["profit", "scaling"],
        tone: "watch",
        title: "Orders don't cover their own costs before ads",
        body: "After product cost, shipping and fees, each delivered order leaves nothing for ads. No ROAS fixes that. Price, product cost and shipping come first.",
      });
    }
  }

  // 5. Cash on returns
  if (m.wastedAd !== undefined && r !== undefined && r > 0) {
    reads.push({
      id: "return-cash",
      focus: ["cod", "profit"],
      tone: "context",
      title: "Cash spent on orders that came back",
      body: `About ${f.big(m.wastedAd)} of your ${f.big(m.adSpend)} ad spend (${f.pct(r)}) bought orders that were returned.${m.returnShippingWaste !== undefined ? ` Shipping them out and back adds roughly ${f.big(m.returnShippingWaste)}.` : ""}`,
      math: "Ad spend on returned orders ≈ ad spend × return rate",
    });
  }

  // 6. COD split
  if (m.codShare !== undefined && m.codRtoCeiling !== undefined && r !== undefined) {
    reads.push({
      id: "cod-split",
      focus: ["cod"],
      tone: "context",
      title: "Is it a COD problem?",
      body: `COD is ${f.pct(m.codShare)} of your orders. If prepaid orders almost never come back, the return rate on COD alone is as high as ${f.pct(m.codRtoCeiling)}. If returns are spread evenly, it is ${f.pct(r)} on both. Your courier report will show which is closer.`,
      math: "Highest possible COD return rate = overall return rate ÷ COD share",
    });
  }

  // 7. First-order payback
  if (m.preAdPerDelivered !== undefined && m.trueCac !== undefined) {
    const diff = m.preAdPerDelivered - m.trueCac;
    reads.push({
      id: "payback",
      focus: ["scaling", "profit"],
      tone: diff < 0 ? "watch" : "fine",
      title: "Does the first order pay for itself?",
      body:
        diff >= 0
          ? `A delivered order leaves ${f.per(m.preAdPerDelivered)} before ads and costs ${f.per(m.trueCac)} to win, so the first order covers its acquisition cost with ${f.per(diff)} to spare.`
          : `A delivered order leaves ${f.per(m.preAdPerDelivered)} before ads and costs ${f.per(m.trueCac)} to win. The first order falls ${f.per(-diff)} short. Repeat orders have to close that gap, and this check can't see your repeat rate.`,
    });
  }

  // 8. Against last period
  if (m.prev) {
    const p = m.prev;
    const dir = p.cppChange > 0.005 ? "up" : p.cppChange < -0.005 ? "down" : "flat";
    const bits: string[] = [
      `Cost per order is ${dir === "flat" ? "about flat" : `${dir} ${Math.abs(Math.round(p.cppChange * 100))}%`}, from ${f.per(p.cpp)} to ${f.per(m.blendedCpp)}.`,
    ];
    if (p.salesRoas !== undefined) {
      bits.push(`Sales per ad ${f.unit} (before discounts) went from ${f.x(p.salesRoas)} to ${f.x(p.salesRoasNow)}.`);
    }
    if (p.extraSpend !== undefined && p.extraSpend > 0) {
      if (p.marginalCpp !== undefined && p.extraOrders !== undefined) {
        bits.push(
          `The extra ${f.big(p.extraSpend)} of spend brought ${Math.round(p.extraOrders).toLocaleString("en-IN")} more orders, at ${f.per(p.marginalCpp)} each against ${f.per(m.blendedCpp)} on average.`,
        );
      } else {
        bits.push(`You spent ${f.big(p.extraSpend)} more and orders didn't grow.`);
      }
    }
    const worse = p.cppChange > 0.1 || (p.marginalCpp !== undefined && p.marginalCpp > m.blendedCpp * 1.3);
    reads.push({
      id: "period",
      focus: ["efficiency", "scaling"],
      tone: worse ? "watch" : "fine",
      title: "Against last period",
      body: bits.join(" "),
      math: "Cost of the extra orders = extra ad spend ÷ extra orders",
    });
  }

  // Selected focus first; original order otherwise.
  return [...reads.filter((x) => x.focus.includes(focus)), ...reads.filter((x) => !x.focus.includes(focus))];
}

export function buildHeadline(m: Metrics, focus: Focus, currency: Currency): string {
  const f = fmt(currency);
  const r = m.rto;
  switch (focus) {
    case "profit":
      if (m.cm2 !== undefined && m.cm2Pct !== undefined) {
        return m.cm2 < 0
          ? `On these numbers, ads cost more than your delivered orders earn after product, shipping and fees. CM2 is ${f.big(m.cm2)}.`
          : `CM2 is ${f.big(m.cm2)}, ${f.pct(m.cm2Pct, 1)} of delivered revenue.${m.platformRoas !== undefined && m.platformDeliveredRoas !== undefined ? ` The ${f.x(m.platformRoas)} in your ads manager is closer to ${f.x(m.platformDeliveredRoas)} once returns are counted.` : ""}`;
      }
      return m.platformRoas !== undefined && m.platformDeliveredRoas !== undefined
        ? `Your ads manager shows ${f.x(m.platformRoas)}. Once returns and refunds are counted it is closer to ${f.x(m.platformDeliveredRoas)}. Add product cost and shipping to see the margin.`
        : `Delivered revenue is ${f.x(m.deliveredRoas)} per ${f.unit} of ads. Add product cost and shipping to see the margin.`;
    case "cod":
      if (r !== undefined && m.wastedAd !== undefined && m.trueCac !== undefined) {
        return `${f.pct(r)} of orders don't arrive. About ${f.big(m.wastedAd)} of ad spend bought orders that came back, and a delivered order costs ${f.per(m.trueCac)} to win, not ${f.per(m.cpp)}.`;
      }
      return "Add your return rate. It is the number this check needs most for a COD question.";
    case "efficiency":
      if (m.prev) {
        const c = m.prev.cppChange;
        return c > 0.005
          ? `Cost per order is up ${Math.round(c * 100)}% on last period, from ${f.per(m.prev.cpp)} to ${f.per(m.blendedCpp)}.${m.trueCac !== undefined ? ` Counting returns, a delivered order costs ${f.per(m.trueCac)}.` : ""}`
          : `Cost per order hasn't risen (${f.per(m.prev.cpp)} to ${f.per(m.blendedCpp)}). If results still feel worse, the loss is probably after the click: returns, refunds or margin.`;
      }
      return `Add last period's spend and orders to see whether efficiency slipped. Today an order costs ${f.per(m.blendedCpp)} to win${m.trueCac !== undefined ? `, or ${f.per(m.trueCac)} per delivered order` : ""}.`;
    case "scaling":
      if (m.prev?.extraSpend !== undefined && m.prev.extraSpend > 0) {
        return m.prev.marginalCpp !== undefined && m.prev.extraOrders !== undefined
          ? `The extra ${f.big(m.prev.extraSpend)} of spend bought ${Math.round(m.prev.extraOrders).toLocaleString("en-IN")} more orders at ${f.per(m.prev.marginalCpp)} each, against ${f.per(m.blendedCpp)} on average.`
          : `You spent ${f.big(m.prev.extraSpend)} more than last period and orders didn't grow.`;
      }
      if (m.preAdPerDelivered !== undefined && m.trueCac !== undefined) {
        return `A delivered order leaves ${f.per(m.preAdPerDelivered)} before ads and costs ${f.per(m.trueCac)} to win. ${m.preAdPerDelivered >= m.trueCac ? "The first order pays for itself." : "The first order doesn't, so payback depends on repeat purchases."}`;
      }
      return "Add last period's spend and orders, plus product cost and shipping, to see whether extra spend is paying back.";
  }
}

/* ───────────────────────── Data direction checklist ───────────────────────── */

export type ChecklistItem = { id: string; focus: Focus[]; title: string; why: string };

const POOL: ChecklistItem[] = [
  {
    id: "cod-split",
    focus: ["cod", "profit", "scaling"],
    title: "Return rate by payment type",
    why: "Pull the last 60 to 90 days of orders with payment method (COD or prepaid) and delivery status. You want one return rate for each, not one blended number.",
  },
  {
    id: "pincode",
    focus: ["cod"],
    title: "Returns by pincode and city",
    why: "Your courier dashboard can export this. Look for a few pincodes, or one courier, that account for a large share of the returns.",
  },
  {
    id: "reasons",
    focus: ["cod"],
    title: "Why orders came back",
    why: "Delivery failure reasons from the courier: refused at the door, not reachable, wrong address. Each one has a different fix, such as confirmation calls, address checks or a prepaid nudge.",
  },
  {
    id: "sku-cost",
    focus: ["profit", "scaling"],
    title: "Product cost and shipping by SKU",
    why: "Landed cost per SKU, plus courier invoices by weight slab and zone. One blended cost percentage hides the SKUs that lose money after shipping.",
  },
  {
    id: "changes",
    focus: ["efficiency", "scaling"],
    title: "What changed in the ad accounts",
    why: "Budget jumps, new audiences or placements, creative swaps, campaigns moved to broad targeting, any attribution window change. Write down the dates.",
  },
  {
    id: "weekly",
    focus: ["efficiency", "scaling"],
    title: "Weekly spend, purchases and cost per purchase",
    why: "Eight weeks, by campaign. A sudden jump points at something you changed. A slow drift points at tired creative or a more crowded auction.",
  },
  {
    id: "repeat",
    focus: ["scaling", "profit"],
    title: "Repeat purchase rate by first-order month",
    why: "The share of each month's new customers who order again within 60 and 90 days. It decides whether a first order that doesn't pay back is a problem or an investment.",
  },
  {
    id: "new-vs-existing",
    focus: ["efficiency", "scaling"],
    title: "Ad spend on new vs. existing customers",
    why: "Retargeting can make the account look healthy while the cost of winning a new customer keeps climbing.",
  },
  {
    id: "discounts",
    focus: ["profit", "cod"],
    title: "Discount codes on returned vs. kept orders",
    why: "Check whether certain codes or offers come with a higher return rate. If they do, the discount is costing more than it shows.",
  },
];

export function buildChecklist(focus: Focus): ChecklistItem[] {
  return [...POOL.filter((i) => i.focus.includes(focus)), ...POOL.filter((i) => !i.focus.includes(focus))].slice(0, 6);
}

export function buildUnconfirmed(m: Metrics): string[] {
  const out: string[] = [];
  if (!m.has.rto) out.push("Return rate wasn't entered, so ad cost and revenue above are shown before returns.");
  if (!m.has.cogs) out.push("Product cost wasn't entered, so there is no margin figure.");
  else if (!m.has.shipping) out.push("Shipping cost wasn't entered, so CM2 isn't calculated.");
  else if (!m.feesKnown) out.push("Payment and COD fees weren't entered, so CM2 is slightly overstated.");
  if (!m.has.cpp) out.push("Cost per order here is ad spend ÷ all orders. Orders that didn't come from ads are counted in, so the real ad-driven cost is probably higher.");
  if (m.has.rto) out.push("Returned orders are assumed to be the same average size as delivered ones. If returns skew to bigger baskets, the damage is larger.");
  if (m.has.cod && m.has.rto) out.push("The COD and prepaid return rates separately. Only the courier or order export can show them.");
  if (!m.has.prev) out.push("Whether things have slipped. That needs last period's spend and orders.");
  out.push("Repeat purchases. Whether a first order that doesn't pay back gets paid back later isn't visible here.");
  return out;
}

export const FORMULA_NOTES = [
  "Delivered revenue = (sales − discounts) × (1 − return rate), minus refunds.",
  "True CAC = cost per purchase ÷ (1 − return rate).",
  "CM1 = delivered revenue − product cost on delivered orders.",
  "CM2 = CM1 − shipping − payment fees − ad spend. Shipping is charged on every order, plus once more on each returned order for the trip back.",
  "Break-even delivered ROAS = 1 ÷ (CM1 − shipping − fees, as a share of delivered revenue).",
];

/* ───────────────────────── Snapshot text ───────────────────────── */

const LABELS: Record<FieldKey, string> = {
  aov: "Average order value",
  sales: "Sales before discounts",
  discounts: "Discounts",
  adSpend: "Ad spend",
  platformRoas: "Ads-manager ROAS",
  cpp: "Cost per purchase (ads manager)",
  rto: "Return rate %",
  codShare: "COD share %",
  refunds: "Refunds",
  cogsPct: "Product cost % of selling price",
  shipping: "Shipping per order",
  feesPct: "Payment fees %",
  prevAdSpend: "Ad spend, last period",
  prevOrders: "Orders, last period",
  prevSales: "Sales, last period",
};
export const FIELD_LABEL = LABELS;

export function snapshotText(inputs: Inputs, currency: Currency, focusLabel: string): string {
  const lines = FIELD_KEYS.filter((k) => inputs[k].trim()).map((k) => `${LABELS[k]}: ${inputs[k].trim()}`);
  return [`Focus: ${focusLabel}`, `Currency: ${currency}`, ...lines].join("\n");
}

/* ───────────────────────── CSV ───────────────────────── */

const norm = (h: string) =>
  h
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/[^a-z0-9% ]/g, "")
    .replace(/\s+/g, " ")
    .trim();

const ALIASES: Record<string, string[]> = {
  orders: ["orders", "total orders", "order count", "orders placed"],
  sales: ["sales", "gross sales", "revenue", "gross revenue", "total sales", "order value"],
  discounts: ["discounts", "discount", "total discounts"],
  adSpend: ["ad spend", "spend", "amount spent", "ads spend", "total ad spend"],
  refunds: ["refunds", "refund", "refund amount"],
  returnedCount: ["returned orders", "rto orders", "returns", "returned"],
  returnedRate: ["rto", "rto %", "rto rate", "return rate", "return rate %"],
  codCount: ["cod orders", "cod"],
  codRate: ["cod share", "cod %", "cod share %"],
};

function splitLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') {
      if (q && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else q = !q;
    } else if (c === "," && !q) {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  out.push(cur);
  return out;
}

const cell = (s: string | undefined) => {
  if (s === undefined) return undefined;
  const n = Number(s.replace(/[₹$,%\s"]/g, ""));
  return Number.isFinite(n) && s.trim() !== "" ? n : undefined;
};

export type CsvResult =
  | { ok: true; values: Partial<Record<FieldKey, string>>; rows: number; found: string[] }
  | { ok: false; message: string };

export const CSV_COLUMNS_HELP = "date, orders, sales, discounts, ad spend, refunds, returned orders, COD orders";

export function parseCsv(text: string): CsvResult {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return { ok: false, message: "That file has no data rows under the header." };
  const header = splitLine(lines[0]).map(norm);
  const col: Record<string, number> = {};
  header.forEach((h, i) => {
    for (const [key, names] of Object.entries(ALIASES)) {
      if (col[key] === undefined && names.includes(h)) col[key] = i;
    }
  });
  if (Object.keys(col).length === 0) {
    return { ok: false, message: `We couldn't find a column we recognise. We look for: ${CSV_COLUMNS_HELP}.` };
  }

  const sums: Record<string, number> = {};
  const weighted: Record<string, { num: number; den: number }> = {};
  let rows = 0;
  for (const line of lines.slice(1)) {
    const cells = splitLine(line);
    const first = norm(cells[0] ?? "");
    if (first === "total" || first === "grand total") continue;
    rows++;
    const ordersHere = col.orders !== undefined ? (cell(cells[col.orders]) ?? 0) : 0;
    for (const key of ["orders", "sales", "discounts", "adSpend", "refunds", "returnedCount", "codCount"]) {
      if (col[key] === undefined) continue;
      const n = cell(cells[col[key]]);
      if (n !== undefined) sums[key] = (sums[key] ?? 0) + n;
    }
    for (const key of ["returnedRate", "codRate"]) {
      if (col[key] === undefined) continue;
      const n = cell(cells[col[key]]);
      if (n === undefined) continue;
      const w = ordersHere > 0 ? ordersHere : 1;
      weighted[key] = { num: (weighted[key]?.num ?? 0) + n * w, den: (weighted[key]?.den ?? 0) + w };
    }
  }

  const values: Partial<Record<FieldKey, string>> = {};
  const found: string[] = [];
  const put = (k: FieldKey, n: number | undefined, label: string, digits = 0) => {
    if (n === undefined || !Number.isFinite(n)) return;
    values[k] = String(+n.toFixed(digits));
    found.push(label);
  };
  put("sales", sums.sales, "sales");
  if (sums.orders > 0 && sums.sales > 0) put("aov", sums.sales / sums.orders, "average order value");
  put("discounts", sums.discounts, "discounts");
  put("adSpend", sums.adSpend, "ad spend");
  put("refunds", sums.refunds, "refunds");

  const orders = sums.orders;
  if (sums.returnedCount !== undefined && orders > 0) put("rto", (sums.returnedCount / orders) * 100, "return rate", 1);
  else if (weighted.returnedRate) put("rto", weighted.returnedRate.num / weighted.returnedRate.den, "return rate", 1);
  if (sums.codCount !== undefined && orders > 0) put("codShare", (sums.codCount / orders) * 100, "COD share", 1);
  else if (weighted.codRate) put("codShare", weighted.codRate.num / weighted.codRate.den, "COD share", 1);

  if (found.length === 0) return { ok: false, message: "The columns were recognised but none had numbers in them." };
  return { ok: true, values, rows, found };
}

export const SAMPLE_CSV = [
  "Week,Orders,Sales,Discounts,Ad spend,Refunds,Returned orders,COD orders",
  "Week 1,600,810000,72000,215000,16000,130,348",
  "Week 2,610,820000,75000,222000,17000,135,352",
  "Week 3,590,800000,70000,220000,16000,128,340",
  "Week 4,600,810000,73000,223000,16000,135,352",
].join("\n");

/* ───────────────────────── First step and readiness ───────────────────────── */

export type ReadinessItem = { id: string; label: string; have: boolean };

export function buildReadiness(inputs: Inputs): ReadinessItem[] {
  const has = (k: FieldKey) => readField(k, inputs[k]).value !== undefined;
  return [
    { id: "rev", label: "Revenue and order value", have: has("sales") && has("aov") },
    { id: "ads", label: "Ad spend", have: has("adSpend") },
    { id: "rto", label: "Return rate (RTO)", have: has("rto") },
    { id: "cod", label: "COD share of orders", have: has("codShare") },
    { id: "cost", label: "Product cost", have: has("cogsPct") },
    { id: "ship", label: "Shipping per order", have: has("shipping") },
    { id: "prev", label: "Last period's spend and orders", have: has("prevAdSpend") && has("prevOrders") },
  ];
}

export function buildFirstStep(m: Metrics | null, focus: Focus): { title: string; body: string } {
  if (!m) {
    return {
      title: "Start with three numbers",
      body: "Enter revenue, average order value and ad spend. That is enough for a first read, and everything else sharpens it.",
    };
  }
  switch (focus) {
    case "profit":
      if (!m.has.cogs || !m.has.shipping)
        return {
          title: "Get product cost and shipping by SKU",
          body: "Until those are in, margin is a guess. Pull landed cost per SKU from your cost sheet and shipping from last month's courier invoices.",
        };
      if (m.cm2 !== undefined && (m.cm2 < 0 || (m.cm2Pct ?? 1) < 0.1))
        return {
          title: "Rank SKUs by what's left after shipping and returns",
          body: "Find the products that lose money once shipping and returns are counted. Reprice or pause those before you touch ad budgets.",
        };
      return {
        title: "Check margin by SKU, not just in total",
        body: "A healthy blend can hide a few products that lose money. Rank SKUs by contribution after shipping and returns.",
      };
    case "cod":
      if (!m.has.rto)
        return {
          title: "Add your return rate",
          body: "It is the number a COD question depends on. Your courier dashboard or Shopify delivery report has it.",
        };
      return {
        title: "Split returns by COD and prepaid",
        body: "Take the last 60 to 90 days of orders and compare the return rate for each payment type. That one cut shows whether to tighten COD, add confirmation calls, or look somewhere else.",
      };
    case "efficiency":
      if (!m.has.prev)
        return {
          title: "Add last period's spend and orders",
          body: "Without them there is nothing to compare against. Use the same length of time as the numbers above.",
        };
      return {
        title: "List what changed in the ad accounts, with dates",
        body: "Budget moves, new audiences, creative swaps, broad targeting. Line the dates up against weekly cost per purchase and look for the week it stepped up.",
      };
    case "scaling":
      if (!m.has.prev)
        return {
          title: "Add last period's spend and orders",
          body: "Scaling is about the cost of the extra orders, and that needs a before and after.",
        };
      return {
        title: "Pull eight weeks of spend and cost per purchase",
        body: "Find the week costs stepped up as budget grew. That is where extra spend stopped paying back. Then check repeat purchase rate to see whether later orders make up for it.",
      };
  }
}
