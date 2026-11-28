// Sample data kept in memory, so the page can be built and shown without the API.
// It covers every state the page has to show. Reviews, uploads and retries change it,
// and uploads move through queued → extracting → extracted over a few seconds.
// It resets when the page reloads.

import type {
  Document,
  DocumentType,
  FieldType,
  PriorValue,
  Review,
  Value,
  VersionStatus,
} from "@lomi/contracts";
import { checkValue, currencyOf } from "@lomi/extraction";
import { OutOfDateError, type DataSource } from "./source";
import * as texts from "./sample-texts";
import { progressOf } from "../progress";

// ---------- Building blocks ----------

const at = (day: number, hour: number) => new Date(Date.UTC(2026, 10, day, hour)).toISOString();

const approved = (reviewedAt: string): Review => ({
  decision: "approved",
  correctedValue: null,
  correctedCurrency: null,
  note: null,
  carriedOver: false,
  carriedFromVersion: null,
  reviewedAt,
});

const corrected = (value: string, note: string | null, reviewedAt: string): Review => ({
  ...approved(reviewedAt),
  decision: "corrected",
  correctedValue: value,
  correctedCurrency: currencyOf(value, ""),
  note,
});

/** A review copied from an earlier version (B4). Like the API, `fromVersion` is the version it was copied from, even if that one was itself carried over. */
const carried = (review: Review, fromVersion: number): Review => ({
  ...review,
  carriedOver: true,
  carriedFromVersion: fromVersion,
});

/** What a value needs before it becomes a full Value. The state follows from the review. */
type Seed = {
  field: string;
  fieldType: FieldType;
  value?: string | null;
  quote?: string | null;
  gapKind?: Value["gapKind"];
  gapReason?: string | null;
  review?: Review | null;
  previous?: Prior | null;
  lastReviewed?: Prior | null;
};

/** An earlier value; its currency is read from its quote when left out, as the worker does. */
type Prior = Omit<PriorValue, "currency"> & { currency?: string | null };

const moneyMark = (type: FieldType, quote: string | null | undefined) =>
  type === "money" && quote ? currencyOf(quote, "") : null;

const fullPrior = (p: Prior | null | undefined, type: FieldType): PriorValue | null =>
  p ? { ...p, currency: p.currency ?? moneyMark(type, p.quote) } : null;

function stateOf(review: Review | null): Value["state"] {
  if (!review) return "pending";
  if (review.carriedOver) return "carried_over";
  return review.decision;
}

function makeValue(docId: string, version: number, seed: Seed): Value {
  const review = seed.review ?? null;
  const value = seed.value ?? null;
  return {
    id: `${docId}-v${version}-${seed.field}`,
    field: seed.field,
    fieldType: seed.fieldType,
    value,
    quote: seed.quote ?? null,
    gapKind: seed.gapKind ?? null,
    gapReason: seed.gapReason ?? null,
    currency: value === null ? null : moneyMark(seed.fieldType, seed.quote),
    state: stateOf(review),
    valueInEffect: review?.correctedValue ?? value,
    review,
    previous: fullPrior(seed.previous, seed.fieldType),
    lastReviewed: fullPrior(seed.lastReviewed, seed.fieldType),
  };
}

// ---------- The sample documents ----------

type SampleVersion = {
  version: number;
  status: VersionStatus;
  createdAt: string;
  text: string | null;
  values: Value[];
};

type SampleDoc = {
  id: string;
  title: string;
  type: DocumentType;
  failureReason: string | null;
  versions: SampleVersion[];
};

/** What a finished extraction produces. */
type Result = { text: string; seeds: Seed[] };

function version(doc: Pick<SampleDoc, "id">, n: number, status: VersionStatus, createdAt: string, result?: Result) {
  return {
    version: n,
    status,
    createdAt,
    text: result?.text ?? null,
    values: (result?.seeds ?? []).map((s) => makeValue(doc.id, n, s)),
  };
}

// Invoice v1, as the LLM read it. Used for the seeded invoice and for any new invoice upload.
const invoiceSeeds: Seed[] = [
  { field: "invoice_number", fieldType: "string", value: "INV-2025-0847", quote: "Invoice Number: INV-2025-0847" },
  { field: "issue_date", fieldType: "date", value: "2025-09-14", quote: "Issue Date: 2025-09-14" },
  { field: "due_date", fieldType: "date", value: "2025-10-14", quote: "Due Date: 2025-10-14" },
  { field: "vendor_name", fieldType: "string", value: "MERIDIAN OFFICE SUPPLIES LLC", quote: "MERIDIAN OFFICE SUPPLIES LLC" },
  { field: "total_amount", fieldType: "money", value: "5230.29", quote: "Total Due: $5,230.29" },
];

const leaseSeeds = (rent: string, rentQuote: string): Seed[] => [
  { field: "tenant_name", fieldType: "string", value: "Dana Okafor", quote: 'Dana Okafor ("Tenant")' },
  { field: "monthly_rent", fieldType: "money", value: rent, quote: rentQuote },
  { field: "security_deposit", fieldType: "money", value: "3525.00", quote: "the sum of $3,525.00 as a security deposit" },
  { field: "lease_start", fieldType: "date", value: "2025-03-01", quote: "commencing on March 1, 2025" },
  { field: "term_months", fieldType: "number", value: "24", quote: "twenty-four (24)\nmonths" },
];

const reportSeeds: Seed[] = [
  { field: "report_quarter", fieldType: "string", value: "Q3 2025", quote: "Reporting Period: Q3 2025" },
  { field: "market_area", fieldType: "string", value: "Eastport-Harborview Submarket", quote: "Market Area: Eastport-Harborview Submarket" },
  {
    field: "vacancy_rate",
    fieldType: "percent",
    gapKind: "quote_not_found",
    gapReason: 'The LLM gave 4.2 with the quote "Vacancy rate: 4.2%", which is not in the document.',
  },
  { field: "average_rent_1br", fieldType: "money", value: "1985", quote: "Average asking rent for a one-bedroom unit reached $1,985 per month" },
  {
    field: "year_over_year_rent_growth",
    fieldType: "percent",
    gapKind: "invalid_value",
    quote: "a year-over-year increase of 3.8%",
    gapReason: 'The LLM gave "3.8% year over year", which is not a percentage.',
  },
  {
    field: "median_household_income",
    fieldType: "money",
    gapKind: "not_found",
    gapReason: "The report does not give a median household income.",
  },
];

/** What a new upload of each type turns into. The sample cannot read the PDF, so it reuses a fixture. */
const templates: Record<DocumentType, Result> = {
  invoice: { text: texts.invoiceV1, seeds: invoiceSeeds },
  lease: { text: texts.lease("$2,350.00"), seeds: leaseSeeds("2350.00", "monthly rent of $2,350.00") },
  market_report: { text: texts.marketReport, seeds: reportSeeds },
};

function buildDocs(): SampleDoc[] {
  // 1. Invoice: v1 fully reviewed, v2 re-extracted. 3 carried over, 2 changed and pending.
  const invoice: SampleDoc = { id: "doc-invoice-001", title: "Invoice — Meridian Office Supplies", type: "invoice", failureReason: null, versions: [] };
  const r1 = approved(at(26, 10));
  const vendorFix = corrected("Meridian Office Supplies LLC", "Use the registered name, not the letterhead capitals.", at(26, 10));
  const v1Reviews: Record<string, Review> = {
    invoice_number: r1,
    issue_date: r1,
    due_date: r1,
    vendor_name: vendorFix,
    total_amount: r1,
  };
  const prior = (field: string): Prior => {
    const s = invoiceSeeds.find((x) => x.field === field)!;
    return { version: 1, value: s.value ?? null, quote: s.quote ?? null, review: v1Reviews[field] };
  };
  invoice.versions = [
    version(invoice, 1, "extracted", at(26, 9), {
      text: texts.invoiceV1,
      seeds: invoiceSeeds.map((s) => ({ ...s, review: v1Reviews[s.field] })),
    }),
    version(invoice, 2, "extracted", at(27, 9), {
      text: texts.invoiceV2,
      seeds: [
        { ...invoiceSeeds[0], review: carried(r1, 1), previous: prior("invoice_number") },
        { ...invoiceSeeds[1], review: carried(r1, 1), previous: prior("issue_date") },
        { field: "due_date", fieldType: "date", value: "2025-11-13", quote: "Due Date: 2025-11-13", previous: prior("due_date") },
        { ...invoiceSeeds[3], review: carried(vendorFix, 1), previous: prior("vendor_name") },
        { field: "total_amount", fieldType: "money", value: "6126.45", quote: "Total Due: $6,126.45", previous: prior("total_amount") },
      ],
    }),
  ];

  // 2. Lease with three versions: the rent changed in v2 (never reviewed) and again in v3,
  //    so v3's rent shows `previous` (v2) and `lastReviewed` (v1).
  const leaseDoc: SampleDoc = { id: "doc-lease-001", title: "Lease excerpt — 1200 Harbor Street, Unit 4B", type: "lease", failureReason: null, versions: [] };
  const l1 = approved(at(25, 15));
  const v1Lease = leaseSeeds("2350.00", "monthly rent of $2,350.00");
  const v2Lease = leaseSeeds("2450.00", "monthly rent of $2,450.00");
  const v3Lease = leaseSeeds("2500.00", "monthly rent of $2,500.00");
  leaseDoc.versions = [
    version(leaseDoc, 1, "extracted", at(25, 14), { text: texts.lease("$2,350.00"), seeds: v1Lease.map((s) => ({ ...s, review: l1 })) }),
    version(leaseDoc, 2, "extracted", at(26, 11), {
      text: texts.lease("$2,450.00"),
      seeds: v2Lease.map((s, i) =>
        s.field === "monthly_rent"
          ? { ...s, previous: { version: 1, value: v1Lease[i].value!, quote: v1Lease[i].quote!, review: l1 } }
          : { ...s, review: carried(l1, 1), previous: { version: 1, value: v1Lease[i].value!, quote: v1Lease[i].quote!, review: l1 } },
      ),
    }),
    version(leaseDoc, 3, "extracted", at(27, 8), {
      text: texts.lease("$2,500.00"),
      seeds: v3Lease.map((s, i) =>
        s.field === "monthly_rent"
          ? {
              ...s,
              previous: { version: 2, value: v2Lease[i].value!, quote: v2Lease[i].quote!, review: null },
              lastReviewed: { version: 1, value: v1Lease[i].value!, quote: v1Lease[i].quote!, review: l1 },
            }
          : {
              ...s,
              review: carried(l1, 2),
              previous: { version: 2, value: v2Lease[i].value!, quote: v2Lease[i].quote!, review: carried(l1, 1) },
            },
      ),
    }),
  ];

  // 3. Market report: fresh, with both kinds of gap pending.
  const report: SampleDoc = { id: "doc-report-001", title: "Market report excerpt — Eastport Rental Market, Q3", type: "market_report", failureReason: null, versions: [] };
  report.versions = [version(report, 1, "extracted", at(27, 10), { text: texts.marketReport, seeds: reportSeeds })];

  // 4. A finished report: a correction with a note, a gap confirmed missing, a gap typed in.
  const westbay: SampleDoc = { id: "doc-sample-westbay", title: "Market brief — Westbay Submarket, Q2", type: "market_report", failureReason: null, versions: [] };
  const w = approved(at(24, 16));
  westbay.versions = [
    version(westbay, 1, "extracted", at(24, 15), {
      text: texts.westbayReport,
      seeds: [
        { field: "report_quarter", fieldType: "string", value: "Q2 2025", quote: "Reporting Period: Q2 2025", review: w },
        { field: "market_area", fieldType: "string", value: "Westbay Submarket", quote: "Market Area: Westbay Submarket", review: w },
        { field: "vacancy_rate", fieldType: "percent", value: "5.1", quote: "stood at 5.1%", review: w },
        {
          field: "average_rent_1br",
          fieldType: "money",
          value: "2010",
          quote: "Average asking rent for a one-bedroom unit was $2,110",
          review: corrected("2110", "The LLM misread the figure; the quote says $2,110.", at(24, 16)),
        },
        {
          field: "year_over_year_rent_growth",
          fieldType: "percent",
          gapKind: "not_found",
          gapReason: "The brief does not give a year-over-year figure.",
          review: w,
        },
        {
          field: "median_household_income",
          fieldType: "money",
          gapKind: "not_found",
          gapReason: "The brief says income figures are in the annual edition.",
          review: corrected("84500", "Taken from the annual edition, page 4.", at(24, 16)),
        },
      ],
    }),
  ];

  // 5. Failed: v1 was replaced while queued, v2 failed. Retry succeeds.
  const harbor: SampleDoc = {
    id: "doc-sample-harbor",
    title: "Invoice — Harbor Print Co.",
    type: "invoice",
    failureReason: "The LLM did not answer within 90 seconds.",
    versions: [],
  };
  harbor.versions = [version(harbor, 1, "superseded", at(27, 7)), version(harbor, 2, "failed", at(27, 7))];

  // 6. Still extracting when the page opens; finishes a few seconds later.
  const pier: SampleDoc = { id: "doc-sample-pier", title: "Lease — 88 Pier Road, Unit 2", type: "lease", failureReason: null, versions: [] };
  pier.versions = [version(pier, 1, "extracting", at(27, 11))];

  return [invoice, leaseDoc, report, westbay, harbor, pier];
}

/** Extraction results the sample hands out when a queued version finishes. */
const finishWith: Record<string, Result> = {
  "doc-sample-harbor": {
    text: texts.harborInvoice,
    seeds: [
      { field: "invoice_number", fieldType: "string", value: "HP-3391", quote: "Invoice Number: HP-3391" },
      { field: "issue_date", fieldType: "date", value: "2025-10-02", quote: "Issue Date: 2025-10-02" },
      { field: "due_date", fieldType: "date", value: "2025-11-01", quote: "Due Date: 2025-11-01" },
      { field: "vendor_name", fieldType: "string", value: "HARBOR PRINT CO.", quote: "HARBOR PRINT CO." },
      { field: "total_amount", fieldType: "money", value: "1000.00", quote: "Total Due: $1,000.00" },
    ],
  },
  "doc-sample-pier": {
    text: texts.pierLease,
    seeds: [
      { field: "tenant_name", fieldType: "string", value: "Sam Reyes", quote: 'Sam Reyes ("Tenant")' },
      { field: "monthly_rent", fieldType: "money", value: "1875.00", quote: "monthly rent of $1,875.00" },
      { field: "security_deposit", fieldType: "money", value: "1875.00", quote: "the sum of $1,875.00 as a\nsecurity deposit" },
      { field: "lease_start", fieldType: "date", value: "2026-01-01", quote: "commencing on January 1, 2026" },
      { field: "term_months", fieldType: "number", value: "12", quote: "twelve (12) months" },
    ],
  },
};

// ---------- The store ----------

let docs = buildDocs();
let nextId = 1;

const newest = (doc: SampleDoc) => doc.versions[doc.versions.length - 1];
const now = () => new Date().toISOString();
/** Hand out copies, so the page never holds the store's own objects. */
const copy = <T>(x: T): T => structuredClone(x);

function find(id: string): SampleDoc {
  const doc = docs.find((d) => d.id === id);
  if (!doc) throw new Error("Document not found");
  return doc;
}

function toDocument(doc: SampleDoc): Document {
  const top = newest(doc);
  return {
    id: doc.id,
    title: doc.title,
    type: doc.type,
    currentVersion: top.version,
    // The newest version is never superseded, so its status is a document status.
    status: top.status as Document["status"],
    failureReason: top.status === "failed" ? doc.failureReason : null,
    progress: progressOf(top.values),
  };
}

/** The sample's stand-in for B4: carry over reviewed values, mark the rest pending. Like the API, every value gets `previous`. */
function carryOver(doc: SampleDoc, n: number): Result {
  const before = [...doc.versions].reverse().find((v) => v.version < n && v.status === "extracted");
  if (!before) return finishWith[doc.id] ?? templates[doc.type];
  return {
    text: before.text ?? "",
    seeds: before.values.map((v) =>
      v.review
        ? {
            ...v,
            review: carried(v.review, before.version),
            previous: { version: before.version, value: v.value, quote: v.quote, review: v.review },
            lastReviewed: null,
          }
        : { ...v, previous: { version: before.version, value: v.value, quote: v.quote, review: null }, lastReviewed: null },
    ),
  };
}

/** queued → extracting after 2 s → extracted after 4 s more, unless a newer version replaced it. */
function runExtraction(doc: SampleDoc, n: number, result: () => Result, startAfterMs = 2000, workMs = 4000) {
  setTimeout(() => {
    const v = doc.versions.find((x) => x.version === n);
    if (v?.status !== "queued") return;
    v.status = "extracting";
    setTimeout(() => {
      if (v.status !== "extracting") return;
      const r = result();
      v.text = r.text;
      v.values = r.seeds.map((s) => makeValue(doc.id, n, s));
      v.status = "extracted";
    }, workMs);
  }, startAfterMs);
}

function addVersion(doc: SampleDoc): number {
  for (const v of doc.versions) if (v.status === "queued" || v.status === "extracting") v.status = "superseded";
  const n = newest(doc).version + 1;
  doc.versions.push(version(doc, n, "queued", now()));
  runExtraction(doc, n, () => carryOver(doc, n));
  return n;
}

function start() {
  const pier = find("doc-sample-pier");
  // Already extracting: skip the queued step and finish after 15 seconds.
  pier.versions[0].status = "queued";
  runExtraction(pier, 1, () => finishWith[pier.id], 0, 15000);
}

const pause = () => new Promise((r) => setTimeout(r, 150));

export const sample: DataSource = {
  async listDocuments() {
    await pause();
    return copy(docs.map(toDocument));
  },

  async getDocument(id) {
    await pause();
    const doc = find(id);
    return copy({ ...toDocument(doc), values: newest(doc).values });
  },

  async createDocument(file, type, title) {
    await pause();
    const doc: SampleDoc = {
      id: `doc-upload-${nextId++}`,
      title: title || file.name.replace(/\.pdf$/i, ""),
      type,
      failureReason: null,
      versions: [],
    };
    doc.versions.push(version(doc, 1, "queued", now()));
    docs.push(doc);
    runExtraction(doc, 1, () => templates[type]);
    return copy(toDocument(doc));
  },

  async uploadVersion(id) {
    await pause();
    const doc = find(id);
    addVersion(doc);
    return { document: copy(toDocument(doc)), isNew: true };
  },

  async retry(id) {
    await pause();
    const doc = find(id);
    const top = newest(doc);
    if (top.status === "failed") {
      top.status = "queued";
      doc.failureReason = null;
      runExtraction(doc, top.version, () => carryOver(doc, top.version));
    }
    return copy(toDocument(doc));
  },

  async review(valueId, request) {
    await pause();
    for (const doc of docs) {
      for (const v of doc.versions) {
        const value = v.values.find((x) => x.id === valueId);
        if (!value) continue;
        if (v !== newest(doc)) {
          throw new OutOfDateError("This document has a newer version. Your review was not saved.");
        }
        // Like the API's 400: a correction must fit the field's type.
        const problem = request.decision === "correct" ? checkValue(value.fieldType, request.value) : null;
        if (problem) throw new Error(problem);
        value.review =
          request.decision === "approve" ? approved(now()) : corrected(request.value, request.note || null, now());
        value.state = stateOf(value.review);
        value.valueInEffect = value.review.correctedValue ?? value.value;
        return copy(value);
      }
    }
    throw new Error("Value not found");
  },

  async listVersions(id) {
    await pause();
    return copy(find(id).versions.map(({ version, status, createdAt }) => ({ version, status, createdAt })));
  },

  async getVersion(id, n) {
    await pause();
    const v = find(id).versions.find((x) => x.version === n);
    if (!v) throw new Error("Version not found");
    return copy({ version: v.version, status: v.status, values: v.values, text: v.text });
  },
};

/** For tests: put the store back to how it starts. */
export function resetSample() {
  docs = buildDocs();
}

// Only in the browser in sample mode: start the "extracting" document, and give the
// console a way to act as another reviewer uploading a new version, to show the 409 path.
if (typeof window !== "undefined" && import.meta.env.MODE === "sample") {
  start();
  (window as unknown as Record<string, unknown>).sampleNewVersion = (id: string) => addVersion(find(id));
}
