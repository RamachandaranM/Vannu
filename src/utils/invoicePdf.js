import { inr } from "./format.js";

/* PDF layout (A4, millimetres). jsPDF's built-in Helvetica does not include the
   rupee glyph, so PDF amounts use the ASCII "Rs." prefix instead of "₹". */
const MARGIN = 14;
const PAGE_WIDTH = 210;
const PAGE_HEIGHT = 297;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;
const CONTENT_BOTTOM = 276;

const COLORS = {
  text: [14, 21, 16],
  muted: [107, 114, 128],
  border: [231, 235, 226],
  surface: [242, 245, 238],
  brand: [29, 138, 76],
  white: [255, 255, 255],
};

const PAY_LABEL = {
  GPay: "Google Pay (UPI)",
  UPI: "UPI",
  PhonePe: "PhonePe",
  Card: "Credit / Debit Card",
  NetBanking: "Net Banking",
  COD: "Cash on Delivery",
};

const PAY_STATUS_LABEL = {
  Pending: "Pending",
  Paid: "Paid",
  Failed: "Failed",
  RefundPending: "Refund pending",
  PartiallyRefunded: "Partially refunded",
  Refunded: "Refunded",
  COD: "Cash on delivery",
  Unknown: "Unknown",
};

const PT_TO_MM = 0.352778;

const money = (value) => inr(value).replace("₹", "Rs. ");

const fmtDate = (value) => {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
};

const setTextColor = (doc, color) => doc.setTextColor(color[0], color[1], color[2]);
const setFillColor = (doc, color) => doc.setFillColor(color[0], color[1], color[2]);
const setDrawColor = (doc, color) => doc.setDrawColor(color[0], color[1], color[2]);

function textHeight(lines, size, lineHeightFactor = 1.28) {
  return lines.length * size * PT_TO_MM * lineHeightFactor;
}

/* Draw a stack of small text rows and return the y coordinate after the block. */
function drawTextRows(doc, rows, x, startY, width, defaultSize = 8) {
  let y = startY;
  for (const row of rows) {
    const value = row?.text == null ? "" : String(row.text);
    if (!value.trim()) continue;
    const size = row.size ?? defaultSize;
    const lineHeightFactor = row.lineHeightFactor ?? 1.28;
    doc.setFont(row.font ?? "helvetica", row.bold ? "bold" : "normal");
    doc.setFontSize(size);
    setTextColor(doc, row.color ?? COLORS.text);
    const lines = doc.splitTextToSize(value, width);
    doc.text(lines, x, y, { lineHeightFactor });
    y += textHeight(lines, size, lineHeightFactor) + (row.gapAfter ?? 0);
  }
  return y;
}

function drawFallbackLogo(doc, x, y, size) {
  setFillColor(doc, COLORS.brand);
  doc.circle(x + size / 2, y + size / 2, size / 2, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(size * 2.1);
  setTextColor(doc, COLORS.white);
  doc.text("V", x + size / 2, y + size * 0.69, { align: "center" });
}

function drawInvoiceHeader(doc, order, config, logoDataUrl) {
  const sellerName = config.legalName || config.name || "Vannu";
  const logoSize = 13;
  const top = MARGIN;

  if (logoDataUrl) {
    try {
      const format = logoDataUrl.startsWith("data:image/png") ? "PNG" : "JPEG";
      doc.addImage(logoDataUrl, format, MARGIN, top, logoSize, logoSize);
    } catch {
      drawFallbackLogo(doc, MARGIN, top, logoSize);
    }
  } else {
    drawFallbackLogo(doc, MARGIN, top, logoSize);
  }

  const leftX = MARGIN + logoSize + 4;
  const leftWidth = 94;
  let leftY = top + 4.5;

  const sellerLines = doc.splitTextToSize(sellerName, leftWidth);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12.5);
  setTextColor(doc, COLORS.text);
  doc.text(sellerLines, leftX, leftY, { lineHeightFactor: 1.12 });
  leftY += textHeight(sellerLines, 12.5, 1.12) + 0.9;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.2);
  setTextColor(doc, COLORS.muted);
  doc.text("Fruit powders", leftX, leftY);
  leftY += 3.8;

  if (config.address) {
    doc.setFontSize(7);
    setTextColor(doc, COLORS.muted);
    const addressLines = doc.splitTextToSize(String(config.address), leftWidth);
    doc.text(addressLines, leftX, leftY, { lineHeightFactor: 1.28 });
    leftY += textHeight(addressLines, 7) + 1.2;
  }

  const compliance = [];
  if (config.gstin) compliance.push(`GSTIN: ${config.gstin}`);
  if (config.fssai) compliance.push(`FSSAI: ${config.fssai}`);
  if (compliance.length) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    setTextColor(doc, COLORS.muted);
    compliance.forEach((line, index) => {
      doc.text(line, leftX, leftY + index * 3.1);
    });
    leftY += compliance.length * 3.1;
  }

  const rightX = PAGE_WIDTH - MARGIN;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(19);
  setTextColor(doc, COLORS.brand);
  doc.text("INVOICE", rightX, top + 6, { align: "right" });

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  setTextColor(doc, COLORS.text);
  doc.text(`#${order.id ?? "—"}`, rightX, top + 12.3, { align: "right" });

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  setTextColor(doc, COLORS.muted);
  doc.text(fmtDate(order.date), rightX, top + 17, { align: "right" });

  const bottom = Math.max(top + logoSize, leftY, top + 18) + 3.5;
  setDrawColor(doc, COLORS.brand);
  doc.setLineWidth(0.6);
  doc.line(MARGIN, bottom, PAGE_WIDTH - MARGIN, bottom);
  return bottom;
}

function drawMeta(doc, order, config, startY) {
  const delivery = order.delivery ?? {};
  const cityLine = [delivery.city, delivery.state].filter(Boolean).join(", ");
  const zipSuffix = delivery.zip ? ` - ${delivery.zip}` : "";
  const deliveryLines = [
    delivery.line1,
    `${cityLine}${zipSuffix}`.trim(),
    config.state && delivery.state ? `Place of supply: ${delivery.state}` : "",
  ].filter((line) => line && line.trim());

  const headingY = startY + 4;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(6.2);
  setTextColor(doc, COLORS.muted);
  doc.text("BILLED TO", MARGIN, headingY);
  doc.text("DELIVER TO", 77, headingY);
  doc.text("PAYMENT", 143, headingY);

  const contentY = headingY + 4.6;
  const billedEnd = drawTextRows(
    doc,
    [
      { text: order.customer || "Guest", bold: true, size: 8.5, gapAfter: 0.6 },
      { text: order.email || "—", size: 7.4, color: COLORS.muted, gapAfter: 0.4 },
      { text: order.phone || "", size: 7.4, color: COLORS.muted },
    ],
    MARGIN,
    contentY,
    58
  );

  const deliveryEnd = drawTextRows(
    doc,
    deliveryLines.map((line, index) => ({
      text: line,
      size: index === 2 ? 7 : 8,
      color: index === 2 ? COLORS.muted : COLORS.text,
      gapAfter: index === 2 ? 0 : 0.6,
    })),
    77,
    contentY,
    60
  );

  const paymentRows = [
    {
      text: PAY_LABEL[order.paymentMethod] ?? order.paymentMethod ?? "—",
      bold: true,
      size: 8.4,
      gapAfter: 0.7,
    },
  ];
  if (order.paymentId) {
    paymentRows.push({
      text: order.paymentId,
      font: "courier",
      size: 7.1,
      color: COLORS.muted,
      gapAfter: 0.8,
    });
  }
  paymentRows.push({
    text: PAY_STATUS_LABEL[order.paymentStatus] ?? order.paymentStatus ?? "—",
    bold: true,
    size: 7.8,
    gapAfter: 0.4,
  });
  if (order.refundedAmount) {
    paymentRows.push({
      text: `Refunded: ${money(order.refundedAmount)}`,
      size: 7.4,
      color: COLORS.muted,
    });
  }
  const paymentEnd = drawTextRows(doc, paymentRows, 143, contentY, 53);

  return Math.max(billedEnd, deliveryEnd, paymentEnd) + 5.5;
}

function tableColumns(config) {
  if (config.hsnCode) {
    return { hasHsn: true, itemX: 16, itemWidth: 79, hsnX: 99, qtyX: 128, rateX: 163, amountX: 196 };
  }
  return { hasHsn: false, itemX: 16, itemWidth: 102, qtyX: 134, rateX: 166, amountX: 196 };
}

function drawTableHeader(doc, y, config) {
  const cols = tableColumns(config);
  setFillColor(doc, COLORS.surface);
  doc.rect(MARGIN, y, CONTENT_WIDTH, 8, "F");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(6.2);
  setTextColor(doc, COLORS.muted);
  const baseline = y + 5.2;
  doc.text("ITEM", cols.itemX, baseline);
  if (cols.hasHsn) doc.text("HSN/SAC", cols.hsnX, baseline);
  doc.text("QTY", cols.qtyX, baseline, { align: "center" });
  doc.text("RATE", cols.rateX, baseline, { align: "right" });
  doc.text("AMOUNT", cols.amountX, baseline, { align: "right" });
  return y + 8;
}

function drawItemRow(doc, item, y, config) {
  const cols = tableColumns(config);
  const nameLines = doc.splitTextToSize(String(item.name ?? "Item"), cols.itemWidth);
  const lineHeightFactor = 1.25;
  const nameSize = 8;
  const rowHeight = Math.max(9.5, textHeight(nameLines, nameSize, lineHeightFactor) + 4.2);
  const baseline = y + 5.1;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(nameSize);
  setTextColor(doc, COLORS.text);
  doc.text(nameLines, cols.itemX, baseline, { lineHeightFactor });

  if (cols.hasHsn) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.2);
    setTextColor(doc, COLORS.muted);
    doc.text(String(config.hsnCode), cols.hsnX, baseline);
  }

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.8);
  setTextColor(doc, COLORS.text);
  doc.text(String(item.qty ?? 0), cols.qtyX, baseline, { align: "center" });
  doc.text(money(item.price), cols.rateX, baseline, { align: "right" });

  doc.setFont("helvetica", "bold");
  doc.text(money((item.price ?? 0) * (item.qty ?? 0)), cols.amountX, baseline, { align: "right" });

  setDrawColor(doc, COLORS.border);
  doc.setLineWidth(0.2);
  doc.line(MARGIN, y + rowHeight, PAGE_WIDTH - MARGIN, y + rowHeight);
  return y + rowHeight;
}

function gstSummary(order, config) {
  const gstPercent = Number(config.gstRate ?? 5);
  const showGst = !!config.gstin && gstPercent > 0;
  const total = Number(order.total ?? 0);
  const taxable = gstPercent > 0 ? total / (1 + gstPercent / 100) : total;
  const tax = total - taxable;
  const intraState = !!config.state && order.delivery?.state === config.state;
  return { gstPercent, showGst, total, taxable, tax, intraState };
}

function measureTotals(order, config) {
  const { showGst, intraState } = gstSummary(order, config);
  const baseRows = 2 + (order.codFee ? 1 : 0);
  let height = baseRows * 5.2 + 12;
  if (showGst) {
    const gstRows = intraState ? 4 : 3;
    height += 4 + gstRows * 4.6 + 5;
  }
  return height;
}

function drawTotals(doc, order, config, startY) {
  const { gstPercent, showGst, total, taxable, tax, intraState } = gstSummary(order, config);
  const labelX = 122;
  const valueX = 196;

  let y = startY + 4;
  const row = (label, value, { bold = false, size = 8, color = COLORS.text, valueColor = color } = {}) => {
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(size);
    setTextColor(doc, color);
    doc.text(label, labelX, y);
    setTextColor(doc, valueColor);
    doc.text(value, valueX, y, { align: "right" });
  };

  row("Subtotal", money(order.subtotal));
  y += 5.2;
  row("Shipping", !order.shipping ? "Free" : money(order.shipping));
  y += 5.2;
  if (order.codFee) {
    row("COD handling", money(order.codFee));
    y += 5.2;
  }

  setDrawColor(doc, COLORS.border);
  doc.setLineWidth(0.25);
  doc.line(labelX, y - 1.2, valueX, y - 1.2);
  y += 4.4;
  row("Total", money(total), { bold: true, size: 10, valueColor: COLORS.brand });
  y += 4.5;

  if (showGst) {
    const boxX = 112;
    const boxWidth = 84;
    const gstRows = intraState
      ? [
          ["Taxable value (incl. GST)", money(taxable)],
          [`CGST (${gstPercent / 2}%)`, money(tax / 2)],
          [`SGST (${gstPercent / 2}%)`, money(tax / 2)],
          ["GST included", money(tax)],
        ]
      : [
          ["Taxable value (incl. GST)", money(taxable)],
          [`IGST (${gstPercent}%)`, money(tax)],
          ["GST included", money(tax)],
        ];

    const boxTop = y + 1.5;
    const boxHeight = gstRows.length * 4.6 + 7;
    setFillColor(doc, COLORS.surface);
    setDrawColor(doc, COLORS.border);
    doc.setLineWidth(0.25);
    doc.roundedRect(boxX, boxTop, boxWidth, boxHeight, 2, 2, "FD");

    let rowY = boxTop + 5.4;
    gstRows.forEach(([label, value], index) => {
      const isLast = index === gstRows.length - 1;
      if (isLast) {
        setDrawColor(doc, COLORS.border);
        doc.line(boxX + 4, rowY - 3.3, boxX + boxWidth - 4, rowY - 3.3);
      }
      doc.setFont("helvetica", isLast ? "bold" : "normal");
      doc.setFontSize(7.3);
      setTextColor(doc, COLORS.muted);
      doc.text(label, boxX + 4, rowY);
      setTextColor(doc, COLORS.text);
      doc.text(value, boxX + boxWidth - 4, rowY, { align: "right" });
      rowY += 4.6;
    });
    y = boxTop + boxHeight;
  }

  return y;
}

function drawNote(doc, config, y) {
  const lines = [
    "This is a computer-generated invoice and does not require a physical signature.",
  ];
  if (config.supportEmail) {
    lines.push(`Questions? Contact ${config.supportEmail}.`);
  }
  const lineHeight = 7.2 * PT_TO_MM * 1.28;
  const height = lines.length * lineHeight + 8;
  setFillColor(doc, COLORS.surface);
  doc.roundedRect(MARGIN, y, CONTENT_WIDTH, height, 2, 2, "F");

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.2);
  setTextColor(doc, COLORS.muted);
  doc.text(lines, MARGIN + 4, y + 5.4, { lineHeightFactor: 1.28 });
  return y + height;
}

function drawContinuationHeader(doc, order, config, pageOrderRefs) {
  const sellerName = config.legalName || config.name || "Vannu";
  const page = doc.getNumberOfPages();
  pageOrderRefs[page] = order.id;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  setTextColor(doc, COLORS.text);
  doc.text(`${sellerName} — Invoice #${order.id ?? "—"} (continued)`, MARGIN, 18);

  setDrawColor(doc, COLORS.border);
  doc.setLineWidth(0.25);
  doc.line(MARGIN, 21, PAGE_WIDTH - MARGIN, 21);
  return 25;
}

function drawPageFooters(doc, pageOrderRefs) {
  const totalPages = doc.getNumberOfPages();
  for (let page = 1; page <= totalPages; page += 1) {
    doc.setPage(page);
    setDrawColor(doc, COLORS.border);
    doc.setLineWidth(0.25);
    doc.line(MARGIN, PAGE_HEIGHT - 15, PAGE_WIDTH - MARGIN, PAGE_HEIGHT - 15);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.5);
    setTextColor(doc, COLORS.muted);
    const ref = pageOrderRefs[page];
    doc.text(`Vannu  |  Invoice ${ref ?? ""}`.trim(), MARGIN, PAGE_HEIGHT - 10);
    doc.text(`Page ${page} of ${totalPages}`, PAGE_WIDTH - MARGIN, PAGE_HEIGHT - 10, { align: "right" });
  }
}

async function loadLogoDataUrl(logoUrl) {
  if (!logoUrl) return null;
  try {
    const response = await fetch(logoUrl);
    if (!response.ok) return null;
    const blob = await response.blob();
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

function safeFileName(value) {
  return String(value ?? "order").replace(/[^a-z0-9._-]+/gi, "-").replace(/^-+|-+$/g, "") || "order";
}

/**
 * Build a single PDF for one or more orders (one invoice per order, starting
 * on a fresh page). Returns the jsPDF document so callers/tests can inspect it.
 */
export async function buildInvoicesPdf({ orders, config = {}, logoUrl = null }) {
  const list = Array.isArray(orders) ? orders.filter(Boolean) : [];
  if (list.length === 0) throw new Error("There are no invoices to download.");

  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
  const logoDataUrl = await loadLogoDataUrl(logoUrl);
  const pageOrderRefs = {};

  list.forEach((order, orderIndex) => {
    if (orderIndex > 0) doc.addPage();
    pageOrderRefs[doc.getNumberOfPages()] = order.id;

    let y = drawInvoiceHeader(doc, order, config, logoDataUrl);
    y = drawMeta(doc, order, config, y);
    y = drawTableHeader(doc, y, config);

    const items = Array.isArray(order.items) ? order.items : [];
    items.forEach((item) => {
      const cols = tableColumns(config);
      const nameLines = doc.splitTextToSize(String(item.name ?? "Item"), cols.itemWidth);
      const rowHeight = Math.max(9.5, textHeight(nameLines, 8, 1.25) + 4.2);
      if (y + rowHeight > CONTENT_BOTTOM - 6) {
        doc.addPage();
        y = drawContinuationHeader(doc, order, config, pageOrderRefs);
        y = drawTableHeader(doc, y, config);
      }
      y = drawItemRow(doc, item, y, config);
    });

    const totalsHeight = measureTotals(order, config);
    if (y + totalsHeight > CONTENT_BOTTOM) {
      doc.addPage();
      y = drawContinuationHeader(doc, order, config, pageOrderRefs);
    }
    y = drawTotals(doc, order, config, y);

    const noteHeight = (config.supportEmail ? 2 : 1) * 7.2 * PT_TO_MM * 1.28 + 8;
    if (y + 5 + noteHeight > CONTENT_BOTTOM) {
      doc.addPage();
      y = drawContinuationHeader(doc, order, config, pageOrderRefs);
    } else {
      y += 5;
    }
    drawNote(doc, config, y);
  });

  drawPageFooters(doc, pageOrderRefs);
  return doc;
}

/** Generate and download a PDF for one order or a combined PDF for many. */
export async function downloadInvoicesPdf({ orders, config, logoUrl }) {
  const list = Array.isArray(orders) ? orders.filter(Boolean) : [];
  const doc = await buildInvoicesPdf({ orders: list, config, logoUrl });
  const ids = list.map((order) => order.id).filter(Boolean);
  const fileName =
    ids.length === 1
      ? `invoice-${safeFileName(ids[0])}.pdf`
      : `vannu-invoices-${ids.length}.pdf`;
  doc.save(fileName);
}
