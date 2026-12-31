import { parsePastedInvoiceDetails } from "./invoiceTextParser.js";
import { createServiceLine, DEFAULT_HEADER_LABELS } from "../pdf/invoicePdf.js";

const date = /^\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i;
const amount = /\b(?:RM|MYR)\s*([\d,]+(?:\.\d+)?)/i;
const reference = /^(?:R\d{4,}|[A-Z]{2,8}[\s-]+\d{5,}-\d+|(?:booking (?:ref(?:erence)?|id)|reference|ref)\s*[:#]\s*.+)$/i;

function clean(raw) {
  return raw.split(/\r?\n/).map(s=>s.trim()
    .replace(/^\*([^*]+)\*\s*(:?)/, "$1$2")
    .replace(/：/g,":").trim());
}

export function isBooking(raw) {
  const rows = clean(raw);
  return rows.some(s=>date.test(s)) && rows.some(s=>amount.test(s) || /\b(?:USD|SGD|TWD|EUR|THB|JPY|HKD)\s*\d/i.test(s));
}

function contacts(rows) {
  const fields = [];
  const address = [];
  let company = "";
  for (const row of rows.filter(Boolean)) {
    const m = row.match(/^([^:]+):\s*(.+)$/);
    const label = m?.[1].trim().toLowerCase();
    const value = m ? m[2].trim() : row;
    if (/^company(?: full)?(?: name)?$/.test(label) || (!label && /\b(?:llc|ltd|sdn bhd|limited|llp)\.?$/i.test(row))) company = value;
    else if (/^(?:(?:complete company|company|legal|billing) address|address|city|postal code|postcode|country)$/.test(label))
      address.push(value);
    else if (/^(?:accounts? |billing )?email(?: address)?$/.test(label) || /^\S+@\S+\.\S+$/.test(value))
      fields.push([/^(accounts?|billing) /.test(label) ? "ACCOUNTS EMAIL" : "EMAIL",value]);
    else if (/^(?:website|web site)$/.test(label) || /^(?:www\.|https?:\/\/)/i.test(row)) fields.push(["WEBSITE",/^https?:/i.test(row)?row:value]);
    else if (/^(?:vat(?: no\.?| number)?|trn|tin|tax number|identification number|registration number|tax id)$/.test(label)) fields.push([label.toUpperCase(),value]);
    else if (/^(?:name|customer name|attention|contact person)$/.test(label) || /^(?:Ms|Mrs|Mr|Dr)\.?\s/i.test(row)) fields.push(["CUSTOMER NAME",value]);
    else if (/^(?:phone|mobile|tel|telephone|contact number)$/.test(label) || /^\+?[\d ()-]{8,18}$/.test(row)) fields.push(["PHONE",value]);
    else if (!label && company && !fields.length) address.push(value);
    else return null;
  }
  if (!company || !address.length) return null;
  const joined = address.map(v=>v.replace(/,\s*$/,"")).join(", ");
  const priority = label=> label==="ACCOUNTS EMAIL" ? 0 : label==="EMAIL" ? 1 : label==="WEBSITE" ? 3 : 2;
  fields.sort(([a],[b])=>priority(a)-priority(b));
  const email = fields.findIndex(([l])=>l.includes("EMAIL"));
  const main = email < 0 ? ["EMAIL",""] : fields.splice(email,1)[0];
  const id = fields.findIndex(([l])=>/VAT|TRN|TIN|TAX|IDENTIFICATION|REGISTRATION/.test(l));
  const phone = fields.findIndex(([label])=>label==="PHONE");
  const index = id < 0 ? phone : id;
  const last = index < 0 ? ["PHONE",""] : fields.splice(index,1)[0];
  return {company,joined,main,last,extra:fields};
}

export function fillBooking(raw, current, decisions = {}) {
  const rows = clean(raw);
  const start = rows.findIndex(s=>date.test(s));
  const profile = start > 0 ? contacts(rows.slice(0,start)) : null;
  const extra = profile?.extra || [];
  const choices = [];
  const fees = new Set();
  const prepared = [];
  const suffixes = new Map();
  const counts = [];
  const checked = [...rows];
  for (const [i,row] of rows.entries()) {
    if (profile && i < start) continue;
    if (start>=0 && i>=start && reference.test(row)) {
      extra.push(["BOOKING REF",row.replace(/^[^:#]+[:#]\s*/,"")]);
      continue;
    }
    let line = row;
    const tagged = row.match(/^(.+?)\s+([A-Z])$/);
    if (tagged && date.test(row) && tagged[1].split(/\s+/).length===2) {
      suffixes.set(tagged[1],row);
      line = tagged[1];
    }
    if (amount.test(line)) line = line.replace(/\s*\+\s*4\s*%\s*$/,()=>{fees.add("+4%");return "";});
    if (/^(?:total\s*)?\+\s*4\s*%$/i.test(line)) { fees.add("+4%"); continue; }
    const units = line.match(/\(\s*(\d+)\s*(?:units?|cars?|vehicles?)\s*\)\s*[-–]?\s*(?:RM|MYR)\s*([\d,]+(?:\.\d+)?)\s*$/i);
    if (units && +units[1]>1) {
      const n = +units[1], price = Number(units[2].replaceAll(",",""));
      const mode = decisions[i];
      if (!mode) choices.push({i,row,n,price});
      const marker = "LVUNIT" + i + "END";
      counts.push({marker,n});
      checked[i] = "RM" + (mode === "each" ? price : price/n) + " x " + n;
      line = line.slice(0,units.index).trim() + " " + marker + " - RM" + price + (mode==="each" ? " x "+n : "");
    }
    prepared.push(line);
  }
  while (prepared.length && !prepared.at(-1)) prepared.pop();
  const invoice = parsePastedInvoiceDetails([...prepared,...fees].join("\n"),current);
  for (const day of invoice.serviceGroups.flatMap(g=>g.dates)) {
    day.date = suffixes.get(day.date) || day.date;
    for (const line of day.lines) {
      for (const {marker,n} of counts) if (line.description.includes(marker)) {
        line.description = line.description.replace(marker,"").trim();
        line.qty = String(n);
      }
    }
  }
  if (profile) {
    const {company,joined,main,last}=profile;
    Object.assign(invoice,{companyName:company,customerName:joined,email:main[1],phone:last[1],
      headerLabels:{...invoice.headerLabels,companyName:DEFAULT_HEADER_LABELS.companyName,customerName:"ADDRESS",email:main[0],phone:last[0]}});
  }
  const lines = invoice.serviceGroups.at(-1).dates.at(-1).lines;
  if (extra.length) {
    for (const [label,value] of extra) {
      lines.push(createServiceLine({kind:"note",description:label+": "+value,qty:""}));
    }
  }
  return {invoice:cleanDraft(invoice), choices, checkedText:checked.join("\n")};
}

function contactRows(line, hasBillingEmail) {
  if (!line.isRemark && line.kind !== "note") return [line];
  const text = line.description.trim();
  if (/^remarks?\s*:?$/i.test(text)) return [];
  if (hasBillingEmail && /^e-?mail\s*:\s*\S+@\S+$/i.test(text)) return [];
  const match = text.match(/^(?:website|booking ref(?:erence)?)\s*:\s*(.+)$/i);
  if (match || (line.isRemark && /^(?:e-?mail|accounts email|tax number|address|phone|trn|vat number)\s*:/i.test(text))) {
    return [{...line,description:match?.[1] ?? text,kind:"note",isNote:false,isRemark:false}];
  }
  return [line];
}

// Recover the original prefix when a WhatsApp message was appended to a number.
export function cleanDraft(invoice) {
  const receiptNumber = String(invoice.receiptNumber ?? "")
    .split(/\*?(?:company (?:full )?name|complete company address|legal address|email address)\*?\s*[:：]/i)[0].trim();
  return {
    ...invoice, receiptNumber,
    serviceGroups: invoice.serviceGroups.map(group=>({
      ...group, dates: group.dates.map(day=>({
        ...day, lines: day.lines.flatMap(line=>contactRows(line,
          invoice.email && /^accounts email$/i.test(invoice.headerLabels?.email)))
      }))
    }))
  };
}
