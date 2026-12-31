import { useEffect, useRef, useState } from "react";
import { loadPdfJs } from "./utils/pdfInvoiceParser";
import { generateInvoicePdf } from "./pdf/invoicePdf";

export function LivePreview({ invoice, tableLayout }) {
  const [zoom, setZoom] = useState(100);
  const [page, setPage] = useState(1);
  const [count, setCount] = useState(1);
  const [state, setState] = useState("Updating…");
  const [error, setError] = useState("");
  const sheet = useRef(null);

  useEffect(() => {
    let stopped = false, task;
    setState("Updating…");
    const timer = setTimeout(async () => {
      try {
        const [{ blob }, pdfjs] = await Promise.all([generateInvoicePdf({ ...invoice, tableLayout }), loadPdfJs()]);
        const data = await blob.arrayBuffer();
        if (stopped) return;
        task = pdfjs.getDocument({data, isEvalSupported:false});
        const doc = await task.promise;
        const pages = doc.numPages;
        const pdfPage = await doc.getPage(Math.min(page, pages));
        if (stopped) return;
        const viewport = pdfPage.getViewport({ scale: 2.3 });
        const canvas = document.createElement("canvas");
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        await pdfPage.render({canvasContext:canvas.getContext("2d"), viewport}).promise;
        if (stopped) return;
        sheet.current.replaceChildren(canvas);
        setCount(pages);
        if (page > pages) setPage(pages);
        setError("");
        setState("Live preview");
      } catch (err) {
        if (!stopped) {
          sheet.current.replaceChildren();
          setError(err.message || "Check your entries.");
          setState("Preview unavailable");
        }
      } finally { task?.destroy(); }
    }, 350);
    return () => { stopped = true; clearTimeout(timer); };
  }, [invoice, tableLayout, page]);

  return <aside className="preview-panel" aria-label="Document preview">
    <div className="tools">
      <strong>{state}</strong>
      <button type="button" aria-label="Previous page" disabled={page<=1} onClick={()=>setPage(page-1)}>‹</button>
      <span>{page} / {count}</span>
      <button type="button" aria-label="Next page" disabled={page>=count} onClick={()=>setPage(page+1)}>›</button>
      <button type="button" aria-label="Zoom out" disabled={zoom<=50} onClick={()=>setZoom(zoom-25)}>−</button>
      <button type="button" aria-label="Fit width" onClick={()=>setZoom(100)}>{zoom}%</button>
      <button type="button" aria-label="Zoom in" disabled={zoom>=250} onClick={()=>setZoom(zoom+25)}>+</button>
    </div>
    <div className="desk">{error && <p role="alert">{error}</p>}<div ref={sheet} style={{width:zoom+"%",margin:"auto"}} /></div>
  </aside>;
}

export function ActionBar({ total, show, toggle, error, children }) {
  return <div className="actions">
    <button className="mobile-switch" type="button" onClick={toggle}>{show ? "Edit" : "Preview"}</button>
    <span className="live-total"><small>Total</small>{total}</span>
    {children}
    {error && <span className="issue" role="alert">{error}</span>}
  </div>;
}

export function useView() {
  const [show, setShow] = useState(false);
  const scroll = useRef(0);
  function toggle() {
    if (!show) scroll.current = window.scrollY;
    setShow(!show);
    requestAnimationFrame(() => window.scrollTo(0, show ? scroll.current : 0));
  }
  return {show,toggle};
}
