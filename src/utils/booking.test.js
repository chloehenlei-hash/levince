import test from "node:test";
import assert from "node:assert/strict";
import { reviewBooking } from "./booking.js";
import { parsePastedInvoiceDetails } from "./invoiceTextParser.js";
import { createEmptyInvoiceData, getInvoiceTotal } from "../pdf/invoicePdf.js";

const parse = text => parsePastedInvoiceDetails(text,createEmptyInvoiceData());

test("WhatsApp dates and seat counts never become prices", () => {
  const text = "Pirelli Asia Pte Ltd\nMs Linda\n11 Jan KLIA to St Regis\n18 seater RM400\n12 Jan KLIA to Hilton\nAlphard RM280\n13 Jan 18 seater RM400 × 2 units";
  const data = parse(text);
  assert.equal(data.companyName, "Pirelli Asia Pte Ltd");
  assert.equal(data.customerName, "Ms Linda");
  assert.deepEqual(data.serviceGroups[0].dates.map(d=>[d.date,+d.lines[0].qty,+d.lines[0].amount]), [["11 Jan",1,400],["12 Jan",1,280],["13 Jan",2,800]]);
  assert.equal(getInvoiceTotal(data),1480);
});
test("vehicle quantities, surcharge and overtime are checked against the message", () => {
  const text = "12 Jan\nAlphard x 2 RM400\nOT RM130 x 2 hours\nMidnight RM140\nMeet & Greet RM50";
  const data = parse(text);
  assert.equal(getInvoiceTotal(data),1250);
  assert.deepEqual(reviewBooking(text,data),[]);
  data.serviceGroups[0].dates[0].lines[0].qty = "1";
  assert.ok(reviewBooking(text,data).length);
});
test("unpriced van stays unpriced and is flagged",()=>{
  const text="11 Jan\n18 seater";
  const data=parse(text);
  assert.equal(getInvoiceTotal(data),0);
  assert.ok(reviewBooking(text,data).length);
});

import {fillBooking,isBooking} from "./quickPaste.js";
test("company profile, inline fee, two emails, reference and tagged date",()=>{
  const text = "*Company full name:* Test LLC\n*Complete company address:* Office 10, Centre\n*City*: Dubai\n*Postal code:* 123456\n*Country:* UAE\n*Email address:* ops@example.com\n*Accounts email address:* billing@example.com\n*Website*: www.example.com\n*VAT number*: 001234567891234\n\n3rd Jan A\nAirport Transfer\nStarex/Staria - RM300 + 4%\n\n*R12345*";
  assert.ok(isBooking(text));
  const {invoice:d}=fillBooking(text, {...createEmptyInvoiceData(),receiptNumber:"INV-1001"});
  assert.equal(d.companyName,"Test LLC");
  assert.equal(d.customerName,"Office 10, Centre, Dubai, 123456, UAE");
  assert.equal(d.email,"billing@example.com");
  assert.equal(d.phone,"001234567891234");
  assert.equal(d.receiptNumber,"INV-1001");
  assert.equal(d.serviceGroups[0].dates[0].date,"3rd Jan A");
  assert.deepEqual(d.serviceGroups[0].dates[0].lines.filter(l=>l.kind==="note").map(l=>l.description),["www.example.com","R12345"]);
  assert.equal(getInvoiceTotal(d),312);
});
test("unlabelled Dubai address and ambiguous vehicle pricing",()=>{
  const text="Test Tours LLC\nSF 05, 2nd Floor,\nDeira, Dubai\nUnited Arab Emirates\nbilling@example.com\nwww.example.com\nTRN: 001234567891234\n\n8th Jan\nAirport Transfer\n14 seater van (2 units) - RM900\n\nTotal + 4%\n\nABC 270108-1234567";
  const {choices}=fillBooking(text,createEmptyInvoiceData());
  assert.equal(choices.length,1);
  for (const [mode,total] of [["total",936],["each",1872]]) {
    const {invoice:d,choices:remaining,checkedText}=fillBooking(text,createEmptyInvoiceData(),{[choices[0].i]:mode});
    assert.equal(remaining.length,0);
    assert.equal(d.headerLabels.phone,"TRN");
    assert.equal(d.serviceGroups[0].dates[0].lines[0].qty,"2");
    assert.equal(getInvoiceTotal(d),total);
    assert.deepEqual(reviewBooking(checkedText,d),[]);
  }
});
test("legal address and ID are not mistaken for phone or price",()=>{
  const text="*Company Name:* Test Concierge LLC\n\n*Identification Number:* 402371000\n\n*Legal Address:* Georgia, Tbilisi, Building 8\n\ninfo@example.com\n\n28th Dec\nAirport Transfer\nAlphard - RM250\n\n+4%";
  const {invoice:d}=fillBooking(text,createEmptyInvoiceData());
  assert.equal(d.headerLabels.phone,"IDENTIFICATION NUMBER");
  assert.equal(d.headerLabels.customerName,"ADDRESS");
  assert.equal(getInvoiceTotal(d),260);
  assert.equal(isBooking("VAT number: 001234567891234"),false);
});

import { cleanDraft } from "./quickPaste.js";
test("repair pasted company text in saved number and put contact notes in separate cells",()=>{
  const d=createEmptyInvoiceData();
  d.receiptNumber="1*Company full name:* Example LLC *Complete company address:* Test";
  d.email="billing@example.com";
  d.headerLabels.email="ACCOUNTS EMAIL";
  const notes=["Remark","EMAIL: ops@example.com","WEBSITE: www.example.com","BOOKING REF: R55459"];
  d.serviceGroups[0].dates[0].lines=notes.map(description=>({description,isRemark:true,isNote:true,kind:"note"}));
  const fixed=cleanDraft(d);
  assert.equal(fixed.receiptNumber,"1");
  const lines=fixed.serviceGroups[0].dates[0].lines;
  assert.deepEqual(lines.map(l=>l.description),["www.example.com","R55459"]);
  assert.ok(lines.every(l=>l.kind==="note" && !l.isRemark && !l.isNote));
});
test("explicit remark heading is consumed while its content survives",()=>{
  const d=parse("Name: Test\n8 Jan\nAirport Transfer - RM300\nRemark\nWait at gate 2");
  const lines=d.serviceGroups[0].dates[0].lines;
  assert.ok(!lines.some(l=>l.description==="Remark"));
  assert.ok(lines.some(l=>l.description==="Wait at gate 2"));
});
