import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import PDFDocument from "pdfkit";
import {
  BYTES_PER_MB,
  type ProjectBillingStatement,
} from "./repos/billing.js";

export type StatementLocale = "zh-HK" | "en";

const FONT_FAMILY = "NotoSansTC";
const FONT_FILE = "NotoSansTC-Regular.otf";

/** Bundled Noto Sans TC (SubsetOTF) — Traditional Chinese + Latin; no OS font dependency. */
function statementFontPath(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  // dist/statement-pdf.js → ../assets/fonts ; src via tsx → same relative layout
  const candidates = [
    path.join(here, "..", "assets", "fonts", FONT_FILE),
    path.join(here, "..", "..", "assets", "fonts", FONT_FILE),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error(
    `Missing bundled CJK font ${FONT_FILE} (looked in: ${candidates.join(", ")})`,
  );
}

function registerStatementFonts(doc: PDFKit.PDFDocument): void {
  doc.registerFont(FONT_FAMILY, statementFontPath());
}

function fontRegular(
  doc: PDFKit.PDFDocument,
  size: number,
  color = "#333",
): PDFKit.PDFDocument {
  return doc.font(FONT_FAMILY).fontSize(size).fillColor(color);
}

function fontEmphasis(
  doc: PDFKit.PDFDocument,
  size: number,
  color = "#111",
): PDFKit.PDFDocument {
  // Single Regular face; emphasis via size/color (keeps package size down).
  return doc.font(FONT_FAMILY).fontSize(size).fillColor(color);
}

type Labels = {
  title: string;
  summaryTitle: string;
  project: string;
  period: string;
  timezone: string;
  currency: string;
  status: string;
  billed: string;
  notBilled: string;
  monthlyFee: string;
  includedMessages: string;
  includedBytes: string;
  usageMessages: string;
  usageBytes: string;
  inbound: string;
  outbound: string;
  meters: string;
  meterMessages: string;
  meterBytes: string;
  overageMessages: string;
  overageTraffic: string;
  lineMonthly: string;
  lineMsgOverage: string;
  lineByteOverage: string;
  estimatedDue: string;
  note: string;
  generated: string;
  units: string;
  mb: string;
  off: string;
  on: string;
};

const LABELS: Record<StatementLocale, Labels> = {
  "zh-HK": {
    title: "月結單（用量計費預覽）",
    summaryTitle: "全部專案月結摘要",
    project: "專案",
    period: "計費期間",
    timezone: "時區",
    currency: "貨幣",
    status: "計費狀態",
    billed: "已啟用計費",
    notBilled: "未計費（尚未設定／已關閉）",
    monthlyFee: "月費",
    includedMessages: "包含訊息額度",
    includedBytes: "包含流量額度",
    usageMessages: "本期訊息用量",
    usageBytes: "本期流量用量",
    inbound: "入站",
    outbound: "出站",
    meters: "計量項目",
    meterMessages: "訊息",
    meterBytes: "流量",
    overageMessages: "訊息超額",
    overageTraffic: "流量超額",
    lineMonthly: "月費小計",
    lineMsgOverage: "訊息超額小計",
    lineByteOverage: "流量超額小計",
    estimatedDue: "估計應付",
    note: "僅供內部對帳預覽，不含付款閘道。不含密鑰或 token。",
    generated: "產生時間",
    units: "則",
    mb: "MB",
    off: "關",
    on: "開",
  },
  en: {
    title: "Monthly statement (billing preview)",
    summaryTitle: "All-projects monthly summary",
    project: "Project",
    period: "Billing period",
    timezone: "Timezone",
    currency: "Currency",
    status: "Billing status",
    billed: "Billing enabled",
    notBilled: "Not billed (unset / disabled)",
    monthlyFee: "Monthly fee",
    includedMessages: "Included message quota",
    includedBytes: "Included traffic quota",
    usageMessages: "Period message usage",
    usageBytes: "Period traffic usage",
    inbound: "Inbound",
    outbound: "Outbound",
    meters: "Active meters",
    meterMessages: "Messages",
    meterBytes: "Traffic",
    overageMessages: "Message overage",
    overageTraffic: "Traffic overage",
    lineMonthly: "Monthly fee",
    lineMsgOverage: "Message overage",
    lineByteOverage: "Traffic overage",
    estimatedDue: "Estimated amount due",
    note: "Internal metering preview only — no payment gateway. No secrets or tokens.",
    generated: "Generated",
    units: "msgs",
    mb: "MB",
    off: "off",
    on: "on",
  },
};

function money(n: number, currency: string): string {
  const v = Number.isFinite(n) ? n : 0;
  return `${currency} ${v.toFixed(2)}`;
}

function fmtBytes(n: number): string {
  const v = Math.max(0, Math.floor(n || 0));
  if (v < 1024) return `${v} B`;
  if (v < BYTES_PER_MB) return `${(v / 1024).toFixed(1)} KB`;
  return `${(v / BYTES_PER_MB).toFixed(3)} MB`;
}

function collectPdf(doc: PDFKit.PDFDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
}

function drawKv(
  doc: PDFKit.PDFDocument,
  label: string,
  value: string,
  x: number,
  y: number,
  labelW = 180,
): number {
  fontRegular(doc, 10, "#333");
  doc.text(label, x, y, { width: labelW, continued: false });
  fontEmphasis(doc, 10, "#111");
  doc.text(value, x + labelW, y, { width: 320 });
  return y + 16;
}

function drawStatementBody(
  doc: PDFKit.PDFDocument,
  statement: ProjectBillingStatement,
  locale: StatementLocale,
  startY: number,
): number {
  const L = LABELS[locale];
  const { config, usage, cost, period } = statement;
  let y = startY;

  fontEmphasis(doc, 14);
  doc.text(`${statement.projectName} (${statement.projectId})`, 50, y);
  y += 22;

  y = drawKv(doc, L.period, `${period.from} → ${period.to}`, 50, y);
  y = drawKv(doc, L.timezone, period.timezone, 50, y);
  y = drawKv(doc, L.currency, config.currency, 50, y);
  y = drawKv(
    doc,
    L.status,
    cost.billed ? L.billed : L.notBilled,
    50,
    y,
  );
  y = drawKv(
    doc,
    L.meters,
    `${L.meterMessages}: ${config.meterMessages ? L.on : L.off} · ${L.meterBytes}: ${config.meterBytes ? L.on : L.off}`,
    50,
    y,
  );
  y += 8;

  doc.moveTo(50, y).lineTo(545, y).strokeColor("#ccc").stroke();
  y += 12;

  fontEmphasis(doc, 11);
  doc.text(locale === "zh-HK" ? "配額與用量" : "Quotas & usage", 50, y);
  y += 18;

  y = drawKv(doc, L.monthlyFee, money(config.monthlyFee, config.currency), 50, y);
  y = drawKv(
    doc,
    L.includedMessages,
    `${config.includedMessages} ${L.units}`,
    50,
    y,
  );
  y = drawKv(doc, L.includedBytes, fmtBytes(config.includedBytes), 50, y);
  y = drawKv(
    doc,
    L.usageMessages,
    `${usage.messages} ${L.units} (${L.inbound} ${usage.inbound} / ${L.outbound} ${usage.outbound})`,
    50,
    y,
  );
  y = drawKv(
    doc,
    L.usageBytes,
    `${fmtBytes(usage.bytes)} (${L.inbound} ${fmtBytes(usage.inboundBytes)} / ${L.outbound} ${fmtBytes(usage.outboundBytes)})`,
    50,
    y,
  );
  y = drawKv(
    doc,
    L.overageMessages,
    `${cost.messageOverageUnits} ${L.units}`,
    50,
    y,
  );
  y = drawKv(
    doc,
    L.overageTraffic,
    `${cost.byteOverageMb.toFixed(4)} ${L.mb} (${fmtBytes(cost.byteOverageBytes)})`,
    50,
    y,
  );
  y += 8;

  doc.moveTo(50, y).lineTo(545, y).strokeColor("#ccc").stroke();
  y += 12;

  fontEmphasis(doc, 11);
  doc.text(locale === "zh-HK" ? "金額明細" : "Line totals", 50, y);
  y += 18;

  y = drawKv(
    doc,
    L.lineMonthly,
    money(cost.monthlyFee, cost.currency),
    50,
    y,
  );
  y = drawKv(
    doc,
    L.lineMsgOverage,
    money(cost.messageOverageCost, cost.currency),
    50,
    y,
  );
  y = drawKv(
    doc,
    L.lineByteOverage,
    money(cost.byteOverageCost, cost.currency),
    50,
    y,
  );
  y += 6;
  fontEmphasis(doc, 12);
  doc.text(L.estimatedDue, 50, y, { width: 180 });
  doc.text(money(cost.estimatedTotal, cost.currency), 230, y, { width: 280 });
  y += 28;

  return y;
}

export async function renderProjectStatementPdf(
  statement: ProjectBillingStatement,
  locale: StatementLocale = "zh-HK",
): Promise<Buffer> {
  const L = LABELS[locale];
  const doc = new PDFDocument({
    size: "A4",
    margin: 50,
    autoFirstPage: true,
    info: {
      Title: `${L.title} · ${statement.projectId} · ${statement.period.yearMonth}`,
      Author: "WA Gateway",
    },
  });
  registerStatementFonts(doc);
  const done = collectPdf(doc);

  fontEmphasis(doc, 18);
  doc.text(L.title, 50, 50);
  fontRegular(doc, 9, "#666");
  doc.text(
    `${L.generated}: ${new Date().toISOString()} · ${L.note}`,
    50,
    74,
    { width: 495 },
  );

  drawStatementBody(doc, statement, locale, 110);
  doc.end();
  return done;
}

export async function renderAllProjectsStatementPdf(
  statements: ProjectBillingStatement[],
  locale: StatementLocale = "zh-HK",
): Promise<Buffer> {
  const L = LABELS[locale];
  const doc = new PDFDocument({
    size: "A4",
    margin: 50,
    autoFirstPage: true,
    info: {
      Title: `${L.summaryTitle} · ${statements[0]?.period.yearMonth ?? ""}`,
      Author: "WA Gateway",
    },
  });
  registerStatementFonts(doc);
  const done = collectPdf(doc);

  const period = statements[0]?.period;
  fontEmphasis(doc, 18);
  doc.text(L.summaryTitle, 50, 50);
  fontRegular(doc, 9, "#666");
  doc.text(
    `${L.generated}: ${new Date().toISOString()} · ${L.note}`,
    50,
    74,
    { width: 495 },
  );

  let y = 100;
  if (period) {
    y = drawKv(doc, L.period, `${period.from} → ${period.to}`, 50, y);
    y = drawKv(doc, L.timezone, period.timezone, 50, y);
    y += 8;
  }

  let grand = 0;
  let currency = "HKD";
  for (const s of statements) {
    if (y > 720) {
      doc.addPage();
      y = 50;
    }
    fontEmphasis(doc, 11);
    doc.text(`${s.projectName} (${s.projectId})`, 50, y);
    y += 16;
    y = drawKv(
      doc,
      L.status,
      s.cost.billed ? L.billed : L.notBilled,
      50,
      y,
    );
    y = drawKv(
      doc,
      L.usageMessages,
      `${s.usage.messages} ${L.units}`,
      50,
      y,
    );
    y = drawKv(doc, L.usageBytes, fmtBytes(s.usage.bytes), 50, y);
    y = drawKv(
      doc,
      L.estimatedDue,
      money(s.cost.estimatedTotal, s.cost.currency),
      50,
      y,
    );
    if (s.cost.billed) {
      grand += s.cost.estimatedTotal;
      currency = s.cost.currency;
    }
    y += 10;
    doc.moveTo(50, y).lineTo(545, y).strokeColor("#ddd").stroke();
    y += 14;
  }

  if (y > 740) {
    doc.addPage();
    y = 50;
  }
  fontEmphasis(doc, 12);
  doc.text(
    locale === "zh-HK" ? "合計（已啟用計費專案）" : "Total (billed projects)",
    50,
    y,
  );
  doc.text(money(grand, currency), 280, y);
  y += 24;
  fontRegular(doc, 9, "#666");
  doc.text(L.note, 50, y, { width: 495 });

  // Detailed pages per project
  for (const s of statements) {
    doc.addPage();
    fontEmphasis(doc, 16);
    doc.text(L.title, 50, 50);
    drawStatementBody(doc, s, locale, 90);
  }

  doc.end();
  return done;
}

export function statementFilename(
  projectId: string | "all",
  yearMonth: string,
  locale: StatementLocale,
): string {
  return `wa-billing-${projectId}-${yearMonth}-${locale}.pdf`;
}
