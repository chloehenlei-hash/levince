const datePrefix = /^(\d{1,2}(?:st|nd|rd|th)?\s+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)(?:\s+\d{4})?)\b\s*[:|–-]?\s+(.+)$/i;

export function bookingText(text) {
  let header = true;
  return String(text || "").split(/\r?\n/).flatMap(raw => {
    const line = raw.trim().replace(/^\[\d+[/.-]\d+[/.-]\d+,?\s+[\d: ]+(?:am|pm)?\]\s*[^:]+:\s*/i, "")
      .replace(/(\d)\s*[×x]\s*(?=\d)/gi, "$1 x ");
    if (/^\d{1,2}\s+[a-z]|\b(?:RM|MYR)\s*\d/i.test(line)) header = false;
    if (header && !line.includes(":")) {
      if (/\b(?:pte\.? ltd|sdn\.? bhd|limited|llp)\.?$/i.test(line)) return "Company: " + line;
      if (/^(?:ms|mrs|mr|dr|miss)\.?\s+/i.test(line)) return "Name: " + line;
      if (/^\S+@\S+\.\S+$/.test(line)) return "Email: " + line;
      if (/^\+?[\d ()-]{8,18}$/.test(line)) return "Phone: " + line;
    }
    const parts = datePrefix.exec(line);
    const rows = parts && !/^(?:to\s+)?\d{1,2}\s+[a-z]{3}\b/i.test(parts[2]) ? parts.slice(1) : [line];
    return rows.map(row => {
      if (/^(?:\*|total|discount|deposit|balance|remark|credit|paid)/i.test(row)) return row;
      const reversed = row.match(/^(.+?)\s+x\s*(\d+)\s*(?:cars?|units?)?\s*[-–]?\s*((?:RM|MYR)\s*[\d,.]+)$/i);
      if (reversed) return reversed[1] + " - " + reversed[3] + " x " + reversed[2];
      return row.replace(/^(.+?[^-\s])\s+((?:RM|MYR)\s*[\d,.]+(?:\s+x\s*[\d.]+\s*(?:units?|cars?|days?|hrs?|hours?)?)*)$/i,"$1 - $2");
    });
  }).join("\n");
}

export function reviewBooking(source, data) {
  const lines = data.serviceGroups.flatMap(g => g.dates.flatMap(d => d.lines));
  const warnings = [];
  const charges = lines.filter(l => +l.amount && !l.isAdjustment);
  if (!charges.length) warnings.push("No priced trips found.");
  const prices = [...bookingText(source).matchAll(/\b(?:rm|myr)\s*([\d,]+(?:\.\d+)?)((?:[ \t]*x[ \t]*\d+(?:\.\d+)?(?:[ \t]*(?:units?|cars?|days?|hrs?|hours?))?)*)/gi)];
  const mismatch = prices.some(([,price,units],i) => {
    const line = charges[i];
    if (!line) return true;
    const qty = [...units.matchAll(/x\s*([\d.]+)/gi)].reduce((n,m)=>n*Number(m[1]),1);
    const actual = Number(line.amount);
    return Math.abs(Math.abs(actual) - Number(price.replaceAll(",",""))*qty) >= .005 || Number(line.qty || 1) !== qty;
  });
  if (mismatch || (prices.length && prices.length !== charges.length))
    warnings.push("Check unit prices and quantities against the original message.");
  if (prices.length && !/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i.test(source))
    warnings.push("Check the service date.");
  if (/\b(?:RM|MYR)\s*\d[\d,.]*\s*\/\s*(?:h|day|trip)/i.test(source))
    warnings.push("Check whether hourly or daily rates should be charged.");
  if (/\?|TBC|TBD|confirm price|pending/i.test(source)) warnings.push("Some details are unconfirmed.");
  for (const l of lines) {
    if (!l.amount && /alphard|seater|vios|staria|midnight|overtime|\bOT\b|meet\s*&\s*greet|airport transfer|day hire/i.test(l.description))
      warnings.push("No separate price for " + l.description);
  }
  return [...new Set(warnings)];
}
