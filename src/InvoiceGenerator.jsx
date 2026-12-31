import { LivePreview, ActionBar, useView } from "./LivePreview";
import { Screenshot, Checks } from "./QuickTools";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  FileText,
  Loader2,
  Plus,
  RefreshCcw,
  RotateCcw,
  Sparkles,
  Trash2,
  UploadCloud,
} from "./icons.js";
import {
  createEmptyInvoiceData,
  createServiceDate,
  createServiceGroup,
  createServiceLine,
  DEFAULT_FOOTER_TEXT,
  DEFAULT_HEADER_LABELS,
  DEFAULT_NOTES_TITLE,
  DEFAULT_PAYMENT_PROFILE,
  DEFAULT_PAYMENT_NOTES,
  defaultInvoiceData,
  generateInvoicePdf,
  getCurrentInvoiceDate,
  getInvoiceSubtotal,
  getInvoiceTotal,
  normaliseInvoiceData,
  PAYMENT_PROFILES,
  validateInvoice,
} from "./pdf/invoicePdf";
import { cleanDraft, fillBooking, isBooking } from "./utils/quickPaste";
import { getPdfFileFromPaste, parsePastedPdfInvoice } from "./utils/pdfInvoiceParser";
import { nextDocumentNumber, withoutPaymentDetails } from "./utils/invoiceForm";
import { callWorkflowApi } from "./workflowApi.js";

const STORAGE_KEY = "levince-invoice-draft";

function formatAmount(value) {
  return value.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function withDefaultPaymentNotes(invoice) {
  const paymentProfile = invoice.paymentProfile ?? DEFAULT_PAYMENT_PROFILE;
  const paymentNotes = invoice.paymentNotes ?? DEFAULT_PAYMENT_NOTES;
  return {
    ...invoice,
    notesTitle: invoice.notesTitle ?? DEFAULT_NOTES_TITLE,
    paymentProfile,
    paymentNotes: paymentProfile === "cimb" ? paymentNotes.replace(/\bCIMBMYKL\b/g, "CIBBMYKL") : paymentNotes,
    footerText: invoice.footerText ?? DEFAULT_FOOTER_TEXT,
  };
}

function readStoredDraft() {
  const today = getCurrentInvoiceDate();
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) return { ...createEmptyInvoiceData(), invoiceDate: today };
    const draft = normaliseInvoiceData(JSON.parse(stored));
    const restored = withDefaultPaymentNotes({ ...draft, invoiceDate: today });
    return cleanDraft(restored);
  } catch {
    return { ...createEmptyInvoiceData(), invoiceDate: today };
  }
}

function Field({ label, value, onChange, onPaste, placeholder, type = "text", required = false }) {
  return (
    <label className="field">
      <span>
        {label}
        {required ? <b> *</b> : null}
      </span>
      <input
        type={type}
        onPaste={onPaste}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

function Section({ title, children }) {
  return (
    <section className="section">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

export default function InvoiceGenerator() {
  const view = useView();
  const revision = useRef(0);
  const [source, setSource] = useState("");
  const [previous, setPrevious] = useState(null);
  const [pending, setPending] = useState(null);
  const [invoice, setInvoice] = useState(readStoredDraft);
  const [previewUrl, setPreviewUrl] = useState("");
  const [generatedBlob, setGeneratedBlob] = useState(null);
  const [filename, setFilename] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [isSharing, setIsSharing] = useState(false);
  const [error, setError] = useState("");
  const [quickPasteText, setQuickPasteText] = useState("");
  const [quickPasteStatus, setQuickPasteStatus] = useState("");
  const [isAiOrganising, setIsAiOrganising] = useState(false);
  const [isPdfDragOver, setIsPdfDragOver] = useState(false);
  const [tableLayout, setTableLayout] = useState("normal");
  const lastPreviewUrl = useRef("");
  const pdfInputRef = useRef(null);

  const [labels, setLabels] = useState(false);
  useEffect(()=>{revision.current++; clearGeneratedOutput(); setError("");},[invoice,tableLayout]);
  useEffect(()=>{revision.current++;},[quickPasteText]);
  const subtotal = useMemo(() => getInvoiceSubtotal(invoice), [invoice]);
  const total = useMemo(() => getInvoiceTotal(invoice), [invoice]);

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(invoice)); }
    catch { setError("Local storage unavailable. Draft not saved."); }
  }, [invoice]);

  useEffect(
    () => () => {
      if (lastPreviewUrl.current) URL.revokeObjectURL(lastPreviewUrl.current);
    },
    [],
  );

  useEffect(() => {
    async function handlePaste(event) {
      const file = getPdfFileFromPaste(event);
      if (!file) {
        if (!event.defaultPrevented && !event.target.closest?.("input, textarea, select, [contenteditable]") && !view.show) {
          handleQuickPaste(event);
        }
        return;
      }
      event.preventDefault();
      await applyPdfFile(file);
    }

    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [invoice, source, view.show]);

  function updateInvoice(field, value) {
    setInvoice((current) => ({ ...current, [field]: value }));
  }

  function applyPaymentProfile(profileKey) {
    const selectedKey = PAYMENT_PROFILES[profileKey] ? profileKey : DEFAULT_PAYMENT_PROFILE;
    const profile = PAYMENT_PROFILES[selectedKey];
    setInvoice((current) => ({
      ...current,
      paymentProfile: selectedKey,
      notesTitle: DEFAULT_NOTES_TITLE,
      paymentNotes: profile.paymentNotes,
      footerText: profile.footerText,
    }));
    clearGeneratedOutput();
  }

  function removePaymentDetails() {
    setInvoice((current) => withoutPaymentDetails(current));
    clearGeneratedOutput();
  }

  async function applyPdfFile(file) {
    if (!file) return;
    setQuickPasteStatus("Reading PDF...");
    try {
      const parsed = await parsePastedPdfInvoice(file, invoice);
      const next = withDefaultPaymentNotes(parsed);
      setSource(""); setPending(null); setPrevious(null);
      setInvoice(next);
      clearGeneratedOutput();
      setError("");
      setQuickPasteStatus("PDF applied. Review the fields, then generate again.");
    } catch (pasteError) {
      setQuickPasteStatus(pasteError.message || "Unable to read this PDF.");
    }
  }

  function handlePdfDrop(event) {
    event.preventDefault();
    setIsPdfDragOver(false);
    const file = Array.from(event.dataTransfer?.files || []).find(
      (item) => item.type === "application/pdf" || /\.pdf$/i.test(item.name || ""),
    );
    applyPdfFile(file);
  }

  function choosePdfFile() {
    pdfInputRef.current?.click();
  }

  function updateHeaderLabel(field, value) {
    setInvoice((current) => ({
      ...current,
      headerLabels: {
        ...DEFAULT_HEADER_LABELS,
        ...(current.headerLabels || {}),
        [field]: value,
      },
    }));
  }

  function getHeaderLabel(field) {
    return invoice.headerLabels?.[field] || DEFAULT_HEADER_LABELS[field] || "";
  }

  function updateServiceGroup(groupId, field, value) {
    setInvoice((current) => ({
      ...current,
      serviceGroups: current.serviceGroups.map((group) =>
        group.id === groupId ? { ...group, [field]: value } : group,
      ),
    }));
  }

  function updateServiceDate(groupId, dateId, field, value) {
    setInvoice((current) => ({
      ...current,
      serviceGroups: current.serviceGroups.map((group) =>
        group.id === groupId
          ? {
              ...group,
              dates: group.dates.map((dateGroup) =>
                dateGroup.id === dateId ? { ...dateGroup, [field]: value } : dateGroup,
              ),
            }
          : group,
      ),
    }));
  }

  function updateServiceLine(groupId, dateId, lineId, field, value) {
    setInvoice((current) => ({
      ...current,
      serviceGroups: current.serviceGroups.map((group) =>
        group.id === groupId
          ? {
              ...group,
              dates: group.dates.map((dateGroup) =>
                dateGroup.id === dateId
                  ? {
                      ...dateGroup,
                      lines: dateGroup.lines.map((line) =>
                        line.id === lineId ? { ...line, [field]: value } : line,
                      ),
                    }
                  : dateGroup,
              ),
            }
          : group,
      ),
    }));
  }

  function clearGeneratedOutput() {
    if (lastPreviewUrl.current) URL.revokeObjectURL(lastPreviewUrl.current);
    lastPreviewUrl.current = "";
    setPreviewUrl("");
    setGeneratedBlob(null);
    setFilename("");
  }

  function addServiceGroup() {
    setInvoice((current) => ({
      ...current,
      serviceGroups: [...current.serviceGroups, createServiceGroup()],
    }));
  }

  function removeServiceGroup(groupId) {
    setInvoice((current) => ({
      ...current,
      serviceGroups:
        current.serviceGroups.length === 1
          ? [createServiceGroup()]
          : current.serviceGroups.filter((group) => group.id !== groupId),
    }));
  }

  function addServiceDate(groupId) {
    setInvoice((current) => ({
      ...current,
      serviceGroups: current.serviceGroups.map((group) =>
        group.id === groupId ? { ...group, dates: [...group.dates, createServiceDate()] } : group,
      ),
    }));
  }

  function removeServiceDate(groupId, dateId) {
    setInvoice((current) => ({
      ...current,
      serviceGroups: current.serviceGroups.map((group) =>
        group.id === groupId
          ? {
              ...group,
              dates:
                group.dates.length === 1
                  ? [createServiceDate()]
                  : group.dates.filter((dateGroup) => dateGroup.id !== dateId),
            }
          : group,
      ),
    }));
  }

  function addServiceLine(groupId, dateId, kind = "charge") {
    const newLine =
      kind === "spacer"
        ? createServiceLine({ kind: "spacer", isSpacer: true })
        : createServiceLine({ kind });
    setInvoice((current) => ({
      ...current,
      serviceGroups: current.serviceGroups.map((group) =>
        group.id === groupId
          ? {
              ...group,
              dates: group.dates.map((dateGroup) =>
                dateGroup.id === dateId
                  ? { ...dateGroup, lines: [...dateGroup.lines, newLine] }
                  : dateGroup,
              ),
            }
          : group,
      ),
    }));
  }

  function removeServiceLine(groupId, dateId, lineId) {
    setInvoice((current) => ({
      ...current,
      serviceGroups: current.serviceGroups.map((group) =>
        group.id === groupId
          ? {
              ...group,
              dates: group.dates.map((dateGroup) =>
                dateGroup.id === dateId
                  ? {
                      ...dateGroup,
                      lines:
                        dateGroup.lines.length === 1
                          ? [createServiceLine()]
                          : dateGroup.lines.filter((line) => line.id !== lineId),
                    }
                  : dateGroup,
              ),
            }
          : group,
      ),
    }));
  }

  async function handleGenerate() {
    setError("");
    const missing = validateInvoice(invoice);
    if (missing.length) {
      setError(`Please complete: ${missing.join(", ")}.`);
      return;
    }

    setIsGenerating(true);
    try {
      const request = revision.current;
      const result = await generateInvoicePdf({ ...invoice, tableLayout });
      if (request !== revision.current) return;
      if (lastPreviewUrl.current) URL.revokeObjectURL(lastPreviewUrl.current);
      const url = URL.createObjectURL(result.blob);
      lastPreviewUrl.current = url;
      setPreviewUrl(url);
      setGeneratedBlob(result.blob);
      setFilename(result.filename);
    } catch (generationError) {
      setError(generationError.message || "Unable to generate PDF.");
    } finally {
      setIsGenerating(false);
    }
  }

  async function handleShare() {
    if (!generatedBlob) return;
    if (isSharing) return;

    const fileName = filename || "Levince Chauffeur.pdf";
    setError("");
    setIsSharing(true);

    try {
      if (typeof File === "undefined" || !navigator.share || !navigator.canShare) {
        setError("Direct PDF sharing is not supported in this browser. Please open this page in Safari or Chrome.");
        return;
      }

      const file = new File([generatedBlob], fileName, { type: "application/pdf" });
      if (!navigator.canShare({ files: [file] })) {
        setError("This browser cannot share PDF files directly. Please open this page in Safari or Chrome.");
        return;
      }

      try {
        await navigator.share({ files: [file] });
      } catch (shareError) {
        if (shareError?.name !== "AbortError") {
          setError(shareError?.message || "Unable to open the PDF share window.");
        }
      }
    } finally {
      setIsSharing(false);
    }
  }

  function resetToSample() {
    setInvoice({ ...defaultInvoiceData(), invoiceDate: getCurrentInvoiceDate() });
    setSource(""); setPending(null); setPrevious(null); setQuickPasteText(""); setQuickPasteStatus("");
    setTableLayout("normal");
    setError("");
    clearGeneratedOutput();
  }

  function clearForm() {
    setInvoice({ ...createEmptyInvoiceData(), invoiceDate: getCurrentInvoiceDate() });
    setSource(""); setPending(null); setPrevious(null); setQuickPasteText(""); setQuickPasteStatus("");
    setTableLayout("normal");
    setError("");
    clearGeneratedOutput();
  }

  function applyNormalPasteText(value, decisions = {}, original = value, warnings = []) {
    const text = value.trim();
    if (!text) { setQuickPasteStatus("Paste booking details first."); return; }
    const { invoice: next, choices, checkedText } = fillBooking(text, invoice, decisions);
    if (choices.length) {
      setPending({text, decisions, original, warnings, choice: choices[0]});
      setQuickPasteStatus("Choose a price to fill this booking.");
      return;
    }
    setPrevious({invoice, source});
    setPending(null);
    setSource({text:original === text && Object.keys(decisions).length ? checkedText : original, warnings});
    setInvoice(next);
    setQuickPasteStatus("Filled automatically. Check the preview before export.");
    setError("");
  }

  function choosePrice(mode) {
    const {text,decisions,original,warnings,choice} = pending;
    applyNormalPasteText(text, {...decisions,[choice.i]:mode},original,warnings);
  }

  function undoPaste() {
    setInvoice(previous.invoice);
    setSource(previous.source);
    setPrevious(null);
    setPending(null);
    setQuickPasteStatus("Previous draft restored.");
  }

  async function applyAiPasteText(value) {
    const text = String(value || "").trim();
    if (!text) {
      setQuickPasteStatus("Paste invoice details first.");
      return;
    }

    setIsAiOrganising(true);
    setQuickPasteStatus("AI is organising the details...");
    const request = revision.current;
    try {
      const result = await callWorkflowApi("parseInvoiceWithGemini", { text });
      if (request !== revision.current) { setQuickPasteStatus("Details changed. Organise again."); return; }
      const organisedText = String(result.normalizedText || "").trim();
      if (!organisedText) throw new Error("No organised text returned.");
      applyNormalPasteText(organisedText, {}, text, result.warnings);
    } catch (aiError) {
      if (request === revision.current) setQuickPasteStatus("AI unavailable. Use Organise for local parsing.");
    } finally {
      setIsAiOrganising(false);
    }
    setError("");
  }

  function applyQuickPaste() {
    applyNormalPasteText(quickPasteText);
  }

  function applyAiQuickPaste() {
    applyAiPasteText(quickPasteText);
  }

  function handleNumberPaste(event) {
    const text = event.clipboardData?.getData("text/plain")?.trim();
    if (!text) return;
    if (isBooking(text)) return handleQuickPaste(event);
    if (/[\r\n@*]|(?:company|address|email|website|vat|trn)\s*[:：]/i.test(text)) {
      event.preventDefault();
      setQuickPasteText(text);
      setQuickPasteStatus("Moved to Quick Paste. Document number unchanged.");
      setPending(null);
    }
  }

  function handleQuickPaste(event) {
    const text = (event.clipboardData?.getData("text/plain") || "").trim();
    if (!text.trim()) return;
    if (!isBooking(text)) return;
    event.preventDefault();
    setQuickPasteText(text);
    applyNormalPasteText(text);
  }

  return (
    <main data-preview={view.show} className="app-shell">
      <header className="topbar">
        <div className="brand-heading">
          <img src={`${import.meta.env.BASE_URL}assets/levince-logo.png`} alt="LeVince" />
          <div>
            <p className="brand-label">LeVince</p>
            <h1>{invoice.documentLabel.toLowerCase()}</h1>
          </div>
        </div>
        <div className="topbar-right">
          <div className="document-quick-panel" aria-label="Document type and number">
            <div className="field document-type-field">
              <span>Document type</span>
              <div className="choice-buttons" role="group" aria-label="Document type">
                {["INVOICE", "RECEIPT", "QUOTATION"].map((type) => (
                  <button key={type} type="button" className="choice-button" aria-pressed={invoice.documentLabel === type} onClick={() => updateInvoice("documentLabel", type)}>
                    {type === "INVOICE" ? "Invoice" : type === "RECEIPT" ? "Receipt" : "Quotation"}
                  </button>
                ))}
              </div>
            </div>
            <div className="number-field">
              <Field label="Document number" onPaste={handleNumberPaste} value={invoice.receiptNumber} required placeholder="104247" onChange={(value) => updateInvoice("receiptNumber", value)} />
              <button type="button" className="number-increment" onClick={() => updateInvoice("receiptNumber", nextDocumentNumber(invoice.receiptNumber))} title="Next document number" aria-label="Increment document number">
                <Plus aria-hidden="true" />
              </button>
            </div>
          </div>
          <div className="topbar-actions">
            <button type="button" className="ghost-button" onClick={resetToSample} title="Load sample invoice">
              <RefreshCcw aria-hidden="true" />
              Sample
            </button>
            <button type="button" className="ghost-button" onClick={clearForm} title="Clear all invoice fields">
              <RotateCcw aria-hidden="true" />
              Clear
            </button>
          </div>
        </div>
      </header>

      <div className="workspace">
        <form className={labels ? "editor" : "editor simple"} onSubmit={(event) => event.preventDefault()}>
          <Section title="Quick Paste">
            <input
              ref={pdfInputRef}
              className="pdf-file-input"
              type="file"
              accept="application/pdf"
              onChange={(event) => {
                applyPdfFile(event.target.files?.[0]);
                event.target.value = "";
              }}
            />
            <div
              className={`pdf-paste-zone ${isPdfDragOver ? "is-drag-over" : ""}`}
              role="button"
              tabIndex={0}
              onClick={choosePdfFile}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") choosePdfFile();
              }}
              onDragOver={(event) => {
                event.preventDefault();
                setIsPdfDragOver(true);
              }}
              onDragLeave={() => setIsPdfDragOver(false)}
              onDrop={handlePdfDrop}
            >
              <UploadCloud aria-hidden="true" />
              <div>
                <strong>Import PDF</strong>
                <span>Paste or drop a PDF here.</span>
              </div>
              <button
                type="button"
                className="secondary-button compact-button"
                onClick={(event) => {
                  event.stopPropagation();
                  choosePdfFile();
                }}
              >
                Choose PDF
              </button>
            </div>
            <label className="field paste-field">
              <span>Booking details</span>
              <textarea
                value={quickPasteText}
                placeholder={"Paste a WhatsApp booking or upload a screenshot…\n\n11 Jan  KLIA to St Regis\n18 seater RM400 x 2"}
                onChange={(event) => {setQuickPasteText(event.target.value);setQuickPasteStatus("");setPending(null);}}
                onPaste={handleQuickPaste}
              />
            </label>
            <p className="mini-instruction">Paste a full booking to fill automatically. Only AI Organise sends text to Gemini.</p>
            <div className="paste-actions">
              <button type="button" className="secondary-button" disabled={isAiOrganising} onClick={applyQuickPaste}>
                <FileText aria-hidden="true" />
                Apply edits
              </button>
              <button type="button" className="ai-button" onClick={applyAiQuickPaste} disabled={isAiOrganising}>
                {isAiOrganising ? <Loader2 className="spin" aria-hidden="true" /> : <Sparkles aria-hidden="true" />}
                AI Organise
              </button>
              {previous && !pending && <button type="button" className="ghost-button" onClick={undoPaste}>Undo paste</button>}
              {quickPasteStatus ? <span role="status">{quickPasteStatus}</span> : null}
              <Screenshot append={setQuickPasteText}/>
            </div>
            {pending ? <div className="checks" role="alert">
              <b>{pending.choice.row}</b>
              <div>Is the quoted amount for all {pending.choice.n} vehicles or each one?</div>
              <div className="paste-actions">
                <button type="button" className="ghost-button" onClick={()=>choosePrice("total")}>RM {formatAmount(pending.choice.price)} total</button>
                <button type="button" className="ghost-button" onClick={()=>choosePrice("each")}>RM {formatAmount(pending.choice.price)} each</button>
              </div>
            </div> : <Checks source={source} invoice={invoice}/> }
          </Section>

          <Section title="Customer">
            <button className="label-toggle" type="button" aria-pressed={labels} onClick={()=>setLabels(!labels)}>{labels ? "Done" : "Edit PDF labels"}</button>
            <div className="particulars-grid">
              <div className="particular-row">
                <Field
                  label="PDF label"
                  value={getHeaderLabel("companyName")}
                  placeholder="COMPANY NAME"
                  onChange={(value) => updateHeaderLabel("companyName", value)}
                />
                <Field
                  label={getHeaderLabel("companyName")}
                  value={invoice.companyName}
                  placeholder="ABC Logistics Sdn Bhd"
                  onChange={(value) => updateInvoice("companyName", value)}
                />
              </div>
              <div className="particular-row">
                <Field
                  label="PDF label"
                  value={getHeaderLabel("customerName")}
                  placeholder="CUSTOMER NAME"
                  onChange={(value) => updateHeaderLabel("customerName", value)}
                />
                <Field
                  label={getHeaderLabel("customerName")}
                  value={invoice.customerName}
                  required
                  placeholder="Melanie Chalil"
                  onChange={(value) => updateInvoice("customerName", value)}
                />
              </div>
              <div className="particular-row">
                <Field
                  label="PDF label"
                  value={getHeaderLabel("email")}
                  placeholder="EMAIL"
                  onChange={(value) => updateHeaderLabel("email", value)}
                />
                <Field
                  label={getHeaderLabel("email")}
                  value={invoice.email}
                  placeholder="customer@email.com"
                  onChange={(value) => updateInvoice("email", value)}
                />
              </div>
              <div className="particular-row">
                <Field
                  label="PDF label"
                  value={getHeaderLabel("phone")}
                  placeholder="PHONE"
                  onChange={(value) => updateHeaderLabel("phone", value)}
                />
                <Field
                  label={getHeaderLabel("phone")}
                  value={invoice.phone}
                  placeholder="012-345 6789"
                  onChange={(value) => updateInvoice("phone", value)}
                />
              </div>
            </div>
          </Section>

          <Section title="Document details">
            <div className="particulars-grid invoice-particulars">
              <div className="particular-row">
                <Field
                  label="PDF label"
                  value={getHeaderLabel("invoiceDate")}
                  placeholder="DATE"
                  onChange={(value) => updateHeaderLabel("invoiceDate", value)}
                />
                <Field
                  label="Date"
                  value={invoice.invoiceDate}
                  required
                  placeholder={getCurrentInvoiceDate()}
                  onChange={(value) => updateInvoice("invoiceDate", value)}
                />
              </div>
              <div className="particular-row">
                <Field
                  label="PDF label"
                  value={getHeaderLabel("invoiceTitle")}
                  placeholder="INVOICE TITLE"
                  onChange={(value) => updateHeaderLabel("invoiceTitle", value)}
                />
                <Field
                  label="Document title"
                  value={invoice.invoiceTitle}
                  required
                  placeholder="LeVince Chauffeur Service"
                  onChange={(value) => updateInvoice("invoiceTitle", value)}
                />
              </div>
            </div>
            <div className="grid two">
              <Field
                label="Currency"
                value={invoice.currency}
                placeholder="RM"
                onChange={(value) => updateInvoice("currency", value)}
              />
            </div>
          </Section>

          <Section title="Services">
            <p className="mini-instruction">
              Add a charge, a text-only note, or a blank line. Service date is optional.
            </p>
            <details className="service-options">
              <summary>More options</summary>
              <label className="field table-layout-field">
                <span>Description width</span>
                <select value={tableLayout} onChange={(event) => setTableLayout(event.target.value)}>
                  <option value="normal">Normal</option>
                  <option value="wider">Wider</option>
                  <option value="extraWide">Extra wide</option>
                </select>
              </label>
            </details>
            <div className="service-groups">
              {invoice.serviceGroups.map((group, groupIndex) => (
                <article className="service-group" key={group.id}>
                  <div className="service-group-header">
                    <Field
                      label={invoice.serviceGroups.length > 1 ? `Section title ${groupIndex + 1}` : "Section title"}
                      value={group.heading}
                      required
                      placeholder="Private Chauffeur Service"
                      onChange={(value) => updateServiceGroup(group.id, "heading", value)}
                    />
                    <button
                      type="button"
                      className="icon-button"
                      onClick={() => removeServiceGroup(group.id)}
                      title="Remove service section"
                    >
                      <Trash2 aria-hidden="true" />
                    </button>
                  </div>

                  <div className="service-dates">
                    {group.dates.map((dateGroup) => (
                      <details className="service-date-card" key={dateGroup.id} open>
                        <summary>{dateGroup.date || "Service"} · {dateGroup.lines[0]?.description || "Add details"}</summary>
                        <div className="service-date-header">
                          <Field
                            label="Service date (optional)"
                            value={dateGroup.date}
                            placeholder="Leave blank if there is no service date"
                            onChange={(value) => updateServiceDate(group.id, dateGroup.id, "date", value)}
                          />
                          <button
                            type="button"
                            className="icon-button"
                            onClick={() => removeServiceDate(group.id, dateGroup.id)}
                            title="Remove this date group"
                          >
                            <Trash2 aria-hidden="true" />
                          </button>
                        </div>

                        <div className="line-items">
                          {dateGroup.lines.map((line) => {
                            const lineKind = line.kind || (line.isSpacer ? "spacer" : line.isNote ? "note" : "charge");
                            if (lineKind === "spacer") {
                              return (
                                <div className="service-spacer-row" key={line.id}>
                                  <span>Blank line</span>
                                  <button type="button" className="icon-button" onClick={() => removeServiceLine(group.id, dateGroup.id, line.id)} title="Remove blank line">
                                    <Trash2 aria-hidden="true" />
                                  </button>
                                </div>
                              );
                            }
                            return (
                            <div className={`line-row service-line-row is-${lineKind}`} key={line.id}>
                              <span className={`line-kind-badge is-${lineKind}`}>{lineKind === "note" ? "Note" : "Charge"}</span>
                              <label className="line-input description-input">
                                <span>Description</span>
                                <input
                                  value={line.description}
                                  placeholder="Airport Transfer"
                                  onChange={(event) =>
                                    updateServiceLine(
                                      group.id,
                                      dateGroup.id,
                                      line.id,
                                      "description",
                                      event.target.value,
                                    )
                                  }
                                />
                              </label>
                              {lineKind === "charge" ? <label className="line-input qty-input">
                                <span>Qty</span>
                                <input
                                  value={line.qty}
                                  inputMode="numeric"
                                  placeholder="1"
                                  onChange={(event) =>
                                    updateServiceLine(group.id, dateGroup.id, line.id, "qty", event.target.value)
                                  }
                                />
                              </label> : null}
                              {lineKind === "charge" ? <label className="line-input amount-input">
                                <span>Amount</span>
                                <input
                                  value={line.amount}
                                  inputMode="decimal"
                                  placeholder="140.00"
                                  onChange={(event) =>
                                    updateServiceLine(group.id, dateGroup.id, line.id, "amount", event.target.value)
                                  }
                                />
                              </label> : null}
                              <button
                                type="button"
                                className="icon-button"
                                onClick={() => removeServiceLine(group.id, dateGroup.id, line.id)}
                                title="Remove description"
                              >
                                <Trash2 aria-hidden="true" />
                              </button>
                            </div>
                            );
                          })}
                        </div>

                        <div className="service-add-actions">
                          <button type="button" className="secondary-button compact-button" onClick={() => addServiceLine(group.id, dateGroup.id, "charge")}>
                            <Plus aria-hidden="true" /> Add charge
                          </button>
                          <button type="button" className="secondary-button compact-button" onClick={() => addServiceLine(group.id, dateGroup.id, "note")}>
                            <Plus aria-hidden="true" /> Add note
                          </button>
                          <button type="button" className="secondary-button compact-button" onClick={() => addServiceLine(group.id, dateGroup.id, "spacer")}>
                            <Plus aria-hidden="true" /> Blank line
                          </button>
                        </div>
                      </details>
                    ))}
                  </div>

                  <button
                    type="button"
                    className="secondary-button compact-button"
                    onClick={() => addServiceDate(group.id)}
                    title="Add date under this service heading"
                  >
                    <Plus aria-hidden="true" />
                    Add date
                  </button>
                </article>
              ))}
            </div>
            <div className="line-footer">
              <button type="button" className="secondary-button" onClick={addServiceGroup} title="Add service section">
                <Plus aria-hidden="true" />
                Add service section
              </button>
              <strong>
                Subtotal: {invoice.currency || "RM"}{" "}
                {formatAmount(total)}
              </strong>
            </div>
            <div className="total-editor">
              <label className="field total-input">
                <span>Total value</span>
                <input
                  value={invoice.totalOverride ?? ""}
                  inputMode="decimal"
                  placeholder={formatAmount(subtotal)}
                  onChange={(event) => updateInvoice("totalOverride", event.target.value)}
                />
              </label>
              <strong>
                Final total: {invoice.currency || "RM"} {formatAmount(total)}
              </strong>
            </div>
          </Section>

          <Section title="Payment Notes">
            <div className="payment-profile-field">
              <div className="payment-profile-header">
                <span>Payment company</span>
                <button type="button" className="payment-remove" onClick={removePaymentDetails} title="Remove all payment notes and footer">
                  <Trash2 aria-hidden="true" /> Remove
                </button>
              </div>
              <div className="choice-buttons" role="group" aria-label="Payment company">
                {Object.entries(PAYMENT_PROFILES).map(([key, profile]) => (
                  <button key={key} type="button" className="choice-button" aria-pressed={invoice.paymentProfile === key} title={profile.label} onClick={() => applyPaymentProfile(key)}>
                    {key === "solution" ? "Solution" : key === "cimb" ? "CIMB" : "SG"}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid two">
              <Field
                label="Notes heading"
                value={invoice.notesTitle ?? ""}
                placeholder={DEFAULT_NOTES_TITLE}
                onChange={(value) => updateInvoice("notesTitle", value)}
              />
              <Field
                label="Footer line"
                value={invoice.footerText ?? ""}
                placeholder={DEFAULT_FOOTER_TEXT}
                onChange={(value) => updateInvoice("footerText", value)}
              />
            </div>
            <label className="field notes-field">
              <span>Payment note body</span>
              <textarea
                value={invoice.paymentNotes ?? ""}
                placeholder={DEFAULT_PAYMENT_NOTES}
                onChange={(event) => updateInvoice("paymentNotes", event.target.value)}
              />
            </label>
          </Section>

        </form>
      <LivePreview invoice={invoice} tableLayout={tableLayout} />
    </div>
    <ActionBar {...view} error={error} total={pending ? "Pending" : invoice.currency + " " + formatAmount(total)}>
      {previewUrl && !pending ? <><a className="primary-button" href={previewUrl} download={filename}>Download PDF</a><button type="button" className="ghost-button" disabled={isSharing} onClick={handleShare}>Share</button></> :
      <button type="button" className="primary-button" disabled={isGenerating || isAiOrganising || Boolean(pending)} onClick={handleGenerate}>{isGenerating ? "Generating…" : "Generate PDF"}</button>}
    </ActionBar>
    </main>
  );
}
