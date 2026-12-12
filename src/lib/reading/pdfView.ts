"use client";
// A PDF in continuous scroll, drawn with pdf.js, with highlights on top. Ported
// from the desktop Marginalia app's reader. It manages its own DOM inside the element it's given;
// React components talk to it through its methods and callbacks.
//
// Highlights are stored in PDF points and drawn as percentages of the page, so
// they keep their place through zooming and resizing.
import { mergeRects, type Rect } from "./notes";

type PdfJs = typeof import("pdfjs-dist");
type PDFDocumentProxy = import("pdfjs-dist").PDFDocumentProxy;
type PageViewport = import("pdfjs-dist").PageViewport;
type RenderTask = import("pdfjs-dist").RenderTask;

// Newer browsers get pdf.js's modern build. Older ones, which lack the global
// Iterator it uses (Chrome before 122, Safari before 18.4), get its "legacy" build.
let pdfjsPromise: Promise<PdfJs> | null = null;
function loadPdfJs(): Promise<PdfJs> {
  pdfjsPromise ??= (async () => {
    if (typeof (globalThis as { Iterator?: unknown }).Iterator === "undefined") {
      await import("./polyfills");
      const pdfjs = (await import("pdfjs-dist/legacy/build/pdf.mjs")) as unknown as PdfJs;
      // The worker needs the same stand-in, so it starts with it and then loads
      // pdf.js's legacy worker.
      const legacy = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url);
      const legacyHref = new URL(legacy, location.href).href;
      // Static imports run in order before the worker takes any messages, so
      // the stand-in is in place first and pdf.js hears its first message.
      const js = (code: string) => URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
      const fill = js("if (!Promise.withResolvers) Promise.withResolvers = function () { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };");
      const boot = js(`import ${JSON.stringify(fill)};\nimport ${JSON.stringify(legacyHref)};`);
      pdfjs.GlobalWorkerOptions.workerPort = new Worker(boot, { type: "module" });
      return pdfjs;
    }
    const pdfjs = await import("pdfjs-dist");
    pdfjs.GlobalWorkerOptions.workerPort = new Worker(new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url), { type: "module" });
    return pdfjs;
  })();
  return pdfjsPromise;
}

const CSS_PER_PT = 96 / 72;
const ZOOMS = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
const GAP = 16;
const MARGIN = 24;

export interface Mark {
  id: string;
  page: number | null;
  rects: Rect[];
  /** Has the student's own words (shown with a margin mark). */
  noted: boolean;
}

interface Page {
  div: HTMLDivElement;
  size: { w: number; h: number } | null;
  vp1: PageViewport | null;
  hl: HTMLDivElement | null;
  gen: number;
  drawn: number;
  drawing: number;
  ready: number;
  visible: boolean;
  task: RenderTask | null;
}

export interface PdfViewEvents {
  onPage?: (n: number, of: number) => void;
  onZoom?: (label: string) => void;
  /** A click on a highlight, or on the page away from one (id null). */
  onMarkClick?: (id: string | null) => void;
  /** Text was selected (or the selection cleared). */
  onSelection?: (has: boolean, at: { x: number; y: number } | null) => void;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  return e;
};

export class PdfView {
  body: HTMLDivElement;
  private doc: PDFDocumentProxy | null = null;
  private task: import("pdfjs-dist").PDFDocumentLoadingTask | null = null;
  private pdfjs: PdfJs | null = null;
  private pages: Page[] = [];
  private base = { w: 612, h: 792 };
  private zoom: number | "fit" = "fit";
  private scale = CSS_PER_PT;
  private observer: IntersectionObserver | null = null;
  private resize: ResizeObserver;
  private marks: Mark[] = [];
  private selected: string | null = null;
  private frame = 0;
  private refitTimer = 0;
  private destroyed = false;
  current = 1;

  constructor(host: HTMLElement, private events: PdfViewEvents = {}) {
    this.body = el("div", "pv-body");
    this.body.tabIndex = 0;
    host.replaceChildren(this.body);
    this.body.addEventListener("scroll", () => this.onScroll(), { passive: true });
    this.body.addEventListener("click", (e) => this.onClick(e));
    document.addEventListener("selectionchange", this.onSelectionChange);
    // Only a real change of width redraws: a redraw drops any text you've selected.
    this.resize = new ResizeObserver(() => {
      clearTimeout(this.refitTimer);
      this.refitTimer = window.setTimeout(() => {
        if (this.doc && this.zoom === "fit" && Math.abs(this.fitScale() - this.scale) > 0.002) this.layout();
      }, 120);
    });
    this.resize.observe(this.body);
  }

  async open(data: Uint8Array, page = 1) {
    this.pdfjs = await loadPdfJs();
    if (this.destroyed) return;
    const task = this.pdfjs.getDocument({ data, enableXfa: false });
    this.task = task;
    const doc = await task.promise;
    if (this.destroyed) return void task.destroy();
    this.doc = doc;
    const vp = (await doc.getPage(1)).getViewport({ scale: 1 });
    this.base = { w: vp.width, h: vp.height };
    const wrap = el("div", "pv-pages");
    this.pages = [];
    for (let i = 0; i < doc.numPages; i++) {
      const div = el("div", "pv-page");
      div.dataset.page = String(i + 1);
      this.pages.push({ div, size: null, vp1: null, hl: null, gen: 0, drawn: 0, drawing: 0, ready: 0, visible: false, task: null });
      wrap.append(div);
    }
    this.body.replaceChildren(wrap);
    this.observer = new IntersectionObserver((entries) => this.onVisible(entries), { root: this.body, rootMargin: "900px 0px" });
    for (const p of this.pages) this.observer.observe(p.div);
    this.layout();
    this.goToPage(page);
    this.events.onPage?.(this.current, doc.numPages);
  }

  get numPages() {
    return this.doc?.numPages ?? 0;
  }

  destroy() {
    this.destroyed = true;
    document.removeEventListener("selectionchange", this.onSelectionChange);
    this.observer?.disconnect();
    this.resize.disconnect();
    for (const p of this.pages) p.task?.cancel();
    this.task?.destroy();
    this.task = null;
    this.doc = null;
  }

  // ---------- zoom ----------

  private fitScale() {
    return Math.max(200, this.body.clientWidth - MARGIN * 2) / this.base.w;
  }

  setZoom(z: number | "fit") {
    if (!this.doc) return;
    this.zoom = z;
    this.layout();
  }

  zoomBy(dir: 1 | -1) {
    const now = this.scale / CSS_PER_PT;
    const next = dir > 0 ? ZOOMS.find((z) => z > now + 0.01) : [...ZOOMS].reverse().find((z) => z < now - 0.01);
    if (next) this.setZoom(next);
  }

  private layout() {
    if (!this.doc) return;
    const anchor = this.anchor();
    this.scale = this.zoom === "fit" ? this.fitScale() : this.zoom * CSS_PER_PT;
    this.events.onZoom?.(this.zoom === "fit" ? "Fit" : Math.round(this.zoom * 100) + "%");
    for (const p of this.pages) {
      const s = p.size ?? this.base;
      p.div.style.width = Math.floor(s.w * this.scale) + "px";
      p.div.style.height = Math.floor(s.h * this.scale) + "px";
      p.div.style.setProperty("--scale-factor", String(this.scale));
      p.gen++;
    }
    if (anchor) this.body.scrollTop = this.pages[anchor.i].div.offsetTop + anchor.frac * this.pages[anchor.i].div.offsetHeight;
    for (const p of this.pages) if (p.visible) this.draw(p);
  }

  private anchor() {
    if (!this.pages.length) return null;
    const i = this.pageAt(this.body.scrollTop);
    const d = this.pages[i].div;
    return { i, frac: (this.body.scrollTop - d.offsetTop) / Math.max(1, d.offsetHeight) };
  }

  private pageAt(y: number) {
    let lo = 0;
    let hi = this.pages.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.pages[mid].div.offsetTop <= y + GAP) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  // ---------- drawing ----------

  private onVisible(entries: IntersectionObserverEntry[]) {
    for (const e of entries) {
      const p = this.pages[Number((e.target as HTMLElement).dataset.page) - 1];
      if (!p) continue;
      p.visible = e.isIntersecting;
      if (p.visible) this.draw(p);
      else {
        p.task?.cancel();
        p.task = null;
        p.drawn = 0;
        p.hl = null;
        p.div.replaceChildren();
      }
    }
  }

  private async draw(p: Page) {
    const doc = this.doc;
    const pdfjs = this.pdfjs;
    if (!doc || !pdfjs || p.drawn === p.gen || p.drawing === p.gen) return;
    const gen = p.gen;
    p.drawing = gen;
    const n = Number(p.div.dataset.page);
    try {
      const page = await doc.getPage(n);
      if (doc !== this.doc || gen !== p.gen) return;
      const raw = page.getViewport({ scale: 1 });
      if (!p.size) {
        p.size = { w: raw.width, h: raw.height };
        p.div.style.width = Math.floor(raw.width * this.scale) + "px";
        p.div.style.height = Math.floor(raw.height * this.scale) + "px";
      }
      const vp = page.getViewport({ scale: this.scale });
      const dpr = window.devicePixelRatio || 1;
      const canvas = el("canvas", "pv-canvas");
      canvas.width = Math.floor(vp.width * dpr);
      canvas.height = Math.floor(vp.height * dpr);
      canvas.style.width = Math.floor(vp.width) + "px";
      canvas.style.height = Math.floor(vp.height) + "px";
      p.task?.cancel();
      p.task = page.render({ canvas, canvasContext: canvas.getContext("2d")!, viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined });
      await p.task.promise;
      if (doc !== this.doc || gen !== p.gen) return;
      const text = el("div", "textLayer");
      p.vp1 = raw;
      p.hl = el("div", "pv-marks");
      p.div.replaceChildren(canvas, p.hl, text);
      p.drawn = gen;
      this.paint(p);
      await new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: text, viewport: vp }).render();
      if (gen === p.gen) p.ready = gen;
    } catch (err) {
      if (!(err instanceof Error && err.name === "RenderingCancelledException")) console.warn("page " + n, err);
    } finally {
      if (p.drawing === gen) p.drawing = 0;
      p.task = null;
    }
  }

  // ---------- highlights ----------

  setMarks(marks: Mark[], selected: string | null) {
    this.marks = marks;
    this.selected = selected;
    for (const p of this.pages) if (p.hl) this.paint(p);
  }

  private paint(p: Page) {
    if (!p.hl || !p.vp1) return;
    const n = Number(p.div.dataset.page);
    const vp = p.vp1;
    const out: HTMLElement[] = [];
    const pct = (v: number, of: number) => (v / of) * 100 + "%";
    for (const m of this.marks) {
      let first = true;
      for (const [pg, x1, y1, x2, y2] of m.rects) {
        if (pg !== n) continue;
        const [a, b] = vp.convertToViewportPoint(x1, y1);
        const [c, d] = vp.convertToViewportPoint(x2, y2);
        const box = el("div", "pv-mark" + (m.id === this.selected ? " selected" : ""));
        box.dataset.id = m.id;
        box.style.left = pct(Math.min(a, c), vp.width);
        box.style.top = pct(Math.min(b, d), vp.height);
        box.style.width = pct(Math.abs(c - a), vp.width);
        box.style.height = pct(Math.abs(d - b), vp.height);
        out.push(box);
        if (first && m.noted) {
          const pin = el("div", "pv-pin");
          pin.dataset.id = m.id;
          pin.style.top = box.style.top;
          pin.style.height = box.style.height;
          out.push(pin);
        }
        first = false;
      }
    }
    p.hl.replaceChildren(...out);
  }

  /** The selected text, as a highlight to save, or null. */
  selection(): { page: number; rects: Rect[]; quote: string } | null {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const range = sel.getRangeAt(0);
    if (!this.body.contains(range.commonAncestorContainer)) return null;
    const quote = sel.toString().replace(/\s+/g, " ").trim();
    if (!quote) return null;
    const boxes = this.pages.filter((p) => p.hl && p.vp1).map((p) => ({ p, box: p.div.getBoundingClientRect() }));
    const raw: Rect[] = [];
    for (const r of Array.from(range.getClientRects())) {
      if (r.width < 1 || r.height < 1) continue;
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const hit = boxes.find(({ box }) => cx >= box.left && cx <= box.right && cy >= box.top && cy <= box.bottom);
      if (!hit || r.height > hit.box.height * 0.2) continue;
      const { p, box } = hit;
      const vp = p.vp1!;
      const k = box.width / vp.width;
      const [x1, y1] = vp.convertToPdfPoint((r.left - box.left) / k, (r.top - box.top) / k);
      const [x2, y2] = vp.convertToPdfPoint((r.right - box.left) / k, (r.bottom - box.top) / k);
      raw.push([Number(p.div.dataset.page), Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)]);
    }
    const rects = mergeRects(raw);
    return rects.length ? { page: rects[0][0], rects, quote: quote.slice(0, 4000) } : null;
  }

  clearSelection() {
    window.getSelection()?.removeAllRanges();
  }

  private onSelectionChange = () => {
    const s = window.getSelection();
    if (!s || s.isCollapsed || !s.rangeCount || !this.body.contains(s.getRangeAt(0).commonAncestorContainer)) {
      this.events.onSelection?.(false, null);
      return;
    }
    const rects = s.getRangeAt(0).getClientRects();
    const last = rects[rects.length - 1];
    this.events.onSelection?.(true, last ? { x: last.right, y: last.bottom } : null);
  };

  private onClick(e: MouseEvent) {
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed) return;
    const div = (e.target as HTMLElement).closest?.(".pv-page") as HTMLDivElement | null;
    const p = div && this.pages[Number(div.dataset.page) - 1];
    if (!p || !p.vp1) return;
    const box = div.getBoundingClientRect();
    const k = box.width / p.vp1.width;
    const [x, y] = p.vp1.convertToPdfPoint((e.clientX - box.left) / k, (e.clientY - box.top) / k);
    const n = Number(div.dataset.page);
    const hit = this.marks.find((m) => m.rects.some(([pg, x1, y1, x2, y2]) => pg === n && x >= x1 - 1 && x <= x2 + 1 && y >= y1 - 1 && y <= y2 + 1));
    if (hit || this.selected) this.events.onMarkClick?.(hit ? hit.id : null);
  }

  scrollToMark(m: Mark) {
    if (m.page == null) return;
    const p = this.pages[m.page - 1];
    if (!p) return;
    const r = m.rects.find((x) => x[0] === m.page);
    let frac = 0;
    if (r) {
      if (p.vp1) frac = Math.min(p.vp1.convertToViewportPoint(r[1], r[4])[1], p.vp1.convertToViewportPoint(r[3], r[2])[1]) / p.vp1.height;
      else {
        const s = p.size ?? this.base;
        frac = (s.h - r[4]) / s.h;
      }
    }
    this.body.scrollTo({ top: Math.max(0, p.div.offsetTop + frac * p.div.offsetHeight - 80), behavior: "instant" as ScrollBehavior });
  }

  // ---------- pages ----------

  private onScroll() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      if (!this.pages.length) return;
      const n = this.pageAt(this.body.scrollTop + this.body.clientHeight * 0.3) + 1;
      if (n !== this.current) {
        this.current = n;
        this.events.onPage?.(n, this.pages.length);
      }
    });
  }

  goToPage(n: number) {
    if (!this.pages.length || !Number.isFinite(n)) return;
    n = Math.max(1, Math.min(this.pages.length, n));
    this.body.scrollTo({ top: this.pages[n - 1].div.offsetTop - GAP, behavior: "instant" as ScrollBehavior });
    this.current = n;
    this.events.onPage?.(n, this.pages.length);
  }

  /** For tests: is the page drawn, with its text, at the current zoom? */
  pageReady(n: number) {
    const p = this.pages[n - 1];
    return !!p && p.ready === p.gen;
  }
}
