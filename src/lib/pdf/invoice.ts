import { ReportPdf } from "./pdfBuilder";
import { formatCents, type InvoiceLine } from "@/lib/billing/invoice";

/**
 * Invoice → PDF, on the shared `ReportPdf` builder. `buildInvoicePdf` composes
 * the document; the browser saves it (`downloadInvoicePdf`) and the server
 * attaches the same bytes to the invoice email.
 */
export interface InvoicePdfData {
  invoiceId: string;
  statusLabel: string;
  issueDate: string;
  dueDate: string;
  periodLabel: string;
  billTo: { name: string; address?: string; city?: string; state?: string; zip?: string; email?: string; phone?: string };
  client: { name: string; address?: string; city?: string; state?: string; zip?: string };
  authorizationNumber?: string;
  saleAgent?: string;
  lines: InvoiceLine[];
  totalHours: number;
  totalCents: number;
  paidCents: number;
  balanceCents: number;
  clientNote?: string;
  terms?: string;
}

const longDate = (key: string) => {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
};
const cityLine = (p: { city?: string; state?: string; zip?: string }) => [[p.city, p.state].filter(Boolean).join(", "), p.zip].filter(Boolean).join(" ");

export function buildInvoicePdf(d: InvoicePdfData): ReportPdf {
  const doc = new ReportPdf();
  doc.header("Invoice", "Pristine Health Staffing", d.invoiceId);

  doc.columns([
    { label: "Bill to", lines: [d.billTo.name, d.billTo.address ?? "", cityLine(d.billTo), d.billTo.email ?? "", d.billTo.phone ?? ""] },
    { label: "Services for", lines: [d.client.name, d.client.address ?? "", cityLine(d.client), d.authorizationNumber ? `Authorization # ${d.authorizationNumber}` : ""] },
    {
      label: "Details",
      lines: [`Issued ${longDate(d.issueDate)}`, `Due ${longDate(d.dueDate)}`, `Period ${d.periodLabel}`, d.saleAgent ? `Sale agent: ${d.saleAgent}` : "", d.statusLabel === "Void" ? "VOID" : ""],
    },
  ]);

  doc.gap(2).table(
    [{ label: "Description" }, { label: "Hours", width: 22, align: "right" }, { label: "Rate", width: 26, align: "right" }, { label: "Amount", width: 30, align: "right" }],
    d.lines.map((l) => [
      { text: l.description, sub: l.detail },
      l.hours.toFixed(2),
      l.rateCents === null ? "—" : `${formatCents(l.rateCents)}/hr`,
      formatCents(l.amountCents),
    ]),
  );

  doc.gap(3);
  doc.amountRow(`Total hours`, d.totalHours.toFixed(2));
  doc.amountRow("Total", formatCents(d.totalCents), d.paidCents === 0);
  if (d.paidCents > 0) {
    doc.amountRow("Paid", `-${formatCents(d.paidCents)}`);
    doc.amountRow("Balance due", formatCents(d.balanceCents), true);
  }

  if (d.clientNote?.trim()) doc.gap(4).field("Note", d.clientNote.trim());
  if (d.terms?.trim()) doc.gap(d.clientNote?.trim() ? 0 : 4).field("Terms & conditions", d.terms.trim());

  doc.footer(`${d.invoiceId} · Pristine Health Staffing`);
  return doc;
}

export function downloadInvoicePdf(d: InvoicePdfData): void {
  buildInvoicePdf(d).save(`${d.invoiceId}.pdf`);
}
