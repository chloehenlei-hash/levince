import {useEffect, useRef, useState} from "react";
import {reviewBooking} from "./utils/booking";

async function readImage(file, progress) {
  if ("TextDetector" in window) {
    const bitmap = await createImageBitmap(file);
    try {
      const rows = await new window.TextDetector().detect(bitmap);
      if (rows.length) return rows.map(r=>r.rawValue).join("\n");
    } finally { bitmap.close(); }
  }
  // Load OCR only on demand. The image stays in this browser.
  const url = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.esm.min.js";
  const {default: OCR} = await import(/* @vite-ignore */ url);
  const worker = await OCR.createWorker("eng", 1, {
    logger: m=>{if (m.status === "recognizing text") progress("Reading " + Math.round(m.progress*100) + "%");}
  });
  try { return (await worker.recognize(file)).data.text; }
  finally { await worker.terminate(); }
}

export function Screenshot({append}) {
  const [status, setStatus] = useState("");
  const input = useRef(null);
  const busy = useRef(false);
  async function load(file) {
    if (!file || busy.current) return;
    busy.current = true;
    setStatus("Loading text recognition…");
    try {
      const text = (await readImage(file,setStatus)).trim();
      if (!text) throw Error();
      append(old=>[old,text].filter(Boolean).join("\n"));
      setStatus("Check recognised dates and prices before organising.");
    } catch { setStatus("Could not read image. Check your connection or paste the text."); }
    finally { busy.current = false; }
  }
  useEffect(()=>{
    function paste(e) {
      const file = Array.from(e.clipboardData?.files || []).find(f=>f.type.startsWith("image/"));
      if (file) { e.preventDefault(); load(file); }
    }
    window.addEventListener("paste",paste);
    return ()=>window.removeEventListener("paste",paste);
  },[append]);
  return <><input hidden ref={input} type="file" accept="image/*" onChange={e=>{load(e.target.files[0]);e.target.value="";}}/>
    <button className="ghost-button" type="button" onClick={()=>input.current.click()}>Screenshot</button>
    {status && <small role="status">{status}</small>}</>;
}

export function Checks({source, invoice}) {
  if (!source) return null;
  const warnings = [...new Set([...reviewBooking(source.text,invoice), ...(Array.isArray(source.warnings) ? source.warnings.map(String) : [])])];
  return warnings.length ? <div className="checks" role="status"><b>Review before export</b>
    {warnings.map(w=><div key={w}>{w}</div>)}</div> : null;
}
