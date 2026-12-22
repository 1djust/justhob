"use client";

import * as React from "react";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { toast } from "sonner";
import { apiFetch, API_BASE_URL } from "@/lib/api";
import { resolveSignedAssetProxyUrl } from "@/lib/signed-asset";

interface DocumentSignatureEditorModalProps {
  docUrl: string;
  onClose: () => void;
  onSignedUrlReady: (signedDocUrl: string) => Promise<void>;
}

interface NormalizedRect {
  x: number; // 0..1
  y: number; // 0..1 from top
  w: number; // 0..1
  h: number; // 0..1
}

interface TextAnnotation {
  id: string;
  page: number; // 1-based page number
  text: string;
  x: number; // 0..1 from left
  y: number; // 0..1 from top
  fontSizePt: number; // relative to a 792pt page height
  color: "#0f172a" | "#1d4ed8";
}

interface SignaturePlacement {
  id: string;
  page: number;
  rect: NormalizedRect;
}

type CopiedItem =
  | {
    kind: "text";
    data: Omit<TextAnnotation, "id" | "page">;
    sourcePage: number;
  }
  | {
    kind: "sig";
    rect: NormalizedRect;
    sourcePage: number;
  };

function hexToRgbTuple(hex: string) {
  if (hex === "#1d4ed8") return rgb(0.114, 0.306, 0.847);
  return rgb(0.059, 0.09, 0.165);
}

export function DocumentSignatureEditorModal({
  docUrl,
  onClose,
  onSignedUrlReady,
}: DocumentSignatureEditorModalProps) {
  const [mode, setMode] = React.useState<"draw" | "upload" | "text">("draw");
  const [hasDrawn, setHasDrawn] = React.useState(false);
  const [sigPreviewUrl, setSigPreviewUrl] = React.useState<string | null>(null);
  const [sigBytes, setSigBytes] = React.useState<{
    bytes: Uint8Array;
    isPng: boolean;
  } | null>(null);

  // Text annotations state
  const [draftText, setDraftText] = React.useState("");
  const [draftFontSize, setDraftFontSize] = React.useState<number>(13);
  const [draftColor, setDraftColor] = React.useState<"#0f172a" | "#1d4ed8">(
    "#0f172a",
  );
  const [textAnnotations, setTextAnnotations] = React.useState<
    TextAnnotation[]
  >([]);
  const [selectedTextId, setSelectedTextId] = React.useState<string | null>(
    null,
  );
  const [editingTextId, setEditingTextId] = React.useState<string | null>(
    null,
  );
  const [stageHeight, setStageHeight] = React.useState<number>(792);

  // Document rendering state
  const [docBytes, setDocBytes] = React.useState<Uint8Array | null>(null);
  const [numPages, setNumPages] = React.useState(1);
  const [currentPage, setCurrentPage] = React.useState(1);
  const [loadingDoc, setLoadingDoc] = React.useState(true);
  const [isProcessing, setIsProcessing] = React.useState(false);

  // Normalized signature placements on pages
  const [sigPlacements, setSigPlacements] = React.useState<
    SignaturePlacement[]
  >([]);
  const [selectedSigId, setSelectedSigId] = React.useState<string | null>(
    null,
  );
  const [copiedItem, setCopiedItem] = React.useState<CopiedItem | null>(null);

  const drawCanvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const isDrawingRef = React.useRef(false);
  const pageCanvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const stageRef = React.useRef<HTMLDivElement | null>(null);
  const dragStateRef = React.useRef<
    | {
      target: "sig";
      id: string;
      type: "move" | "resize";
      startX: number;
      startY: number;
      startBox: NormalizedRect;
    }
    | {
      target: "text";
      id: string;
      startX: number;
      startY: number;
      startPos: { x: number; y: number };
    }
    | null
  >(null);

  const isPdf = /^data:application\/pdf|\.pdf(\?|$)/i.test(docUrl);
  const [resolvedDocUrl, setResolvedDocUrl] = React.useState<string>(() =>
    docUrl.startsWith("data:")
      ? docUrl
      : `/api/documents/proxy?url=${encodeURIComponent(docUrl)}`,
  );

  // Load document bytes once (resolving a short-lived signed URL when available)
  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoadingDoc(true);
      try {
        const targetUrl = docUrl.startsWith("data:")
          ? docUrl
          : await resolveSignedAssetProxyUrl(docUrl);
        if (cancelled) return;
        setResolvedDocUrl(targetUrl);
        const res = await fetch(targetUrl);
        if (!res.ok) throw new Error("Unable to load document.");
        const bytes = new Uint8Array(await res.arrayBuffer());
        if (cancelled) return;
        setDocBytes(bytes);

        if (isPdf) {
          const pdfjs = await import("pdfjs-dist");
          pdfjs.GlobalWorkerOptions.workerSrc = new URL(
            "pdfjs-dist/build/pdf.worker.min.mjs",
            import.meta.url,
          ).toString();
          const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
          if (cancelled) return;
          setNumPages(pdf.numPages);
          setCurrentPage(pdf.numPages); // Default to last page (signature page)
        }
      } catch (err: unknown) {
        if (!cancelled) {
          toast.error(
            err instanceof Error ? err.message : "Failed to load document",
          );
        }
      } finally {
        if (!cancelled) setLoadingDoc(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [docUrl, isPdf]);

  // Render current PDF page onto pageCanvasRef
  React.useEffect(() => {
    if (!isPdf || !docBytes) return;
    let cancelled = false;
    (async () => {
      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = new URL(
          "pdfjs-dist/build/pdf.worker.min.mjs",
          import.meta.url,
        ).toString();
        const pdf = await pdfjs.getDocument({ data: docBytes.slice() }).promise;
        const page = await pdf.getPage(currentPage);
        const viewport = page.getViewport({ scale: 1.5 });
        const canvas = pageCanvasRef.current;
        if (!canvas || cancelled) return;
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        await page.render({ canvasContext: ctx, viewport, canvas }).promise;
        if (!cancelled && stageRef.current) {
          setStageHeight(stageRef.current.clientHeight || viewport.height);
        }
      } catch {
        // handled on load
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isPdf, docBytes, currentPage]);

  // Keep stageHeight synced on window resize for accurate text size preview
  React.useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const h = entries[0]?.contentRect.height;
      if (h && h > 0) setStageHeight(h);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [loadingDoc]);

  // Drawing canvas handlers
  const getDrawPos = (
    e: React.PointerEvent<HTMLCanvasElement>,
    canvas: HTMLCanvasElement,
  ) => {
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const handleDrawDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = drawCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    canvas.setPointerCapture(e.pointerId);
    const pos = getDrawPos(e, canvas);
    ctx.strokeStyle = "#0f172a";
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(pos.x, pos.y);
    isDrawingRef.current = true;
    setHasDrawn(true);
  };

  const handleDrawMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    const canvas = drawCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const pos = getDrawPos(e, canvas);
    ctx.lineTo(pos.x, pos.y);
    ctx.stroke();
  };

  const ensureDefaultSigPlacement = React.useCallback(() => {
    setSigPlacements((prev) => {
      if (prev.length > 0) return prev;
      const id = `sig-${Date.now()}`;
      setSelectedSigId(id);
      setSelectedTextId(null);
      return [
        {
          id,
          page: currentPage,
          rect: { x: 0.12, y: 0.72, w: 0.28, h: 0.11 },
        },
      ];
    });
  }, [currentPage]);

  const handleDrawUp = async () => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    const canvas = drawCanvasRef.current;
    if (!canvas) return;
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/png"),
    );
    if (!blob) return;
    setSigBytes({
      bytes: new Uint8Array(await blob.arrayBuffer()),
      isPng: true,
    });
    setSigPreviewUrl(URL.createObjectURL(blob));
    ensureDefaultSigPlacement();
  };

  const clearDrawn = () => {
    const canvas = drawCanvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext("2d");
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
    }
    setHasDrawn(false);
    setSigBytes(null);
    setSigPreviewUrl(null);
    setSigPlacements([]);
    setSelectedSigId(null);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Please select a PNG or JPG signature image.");
      return;
    }
    setSigBytes({
      bytes: new Uint8Array(await file.arrayBuffer()),
      isPng: file.type === "image/png",
    });
    setSigPreviewUrl(URL.createObjectURL(file));
    ensureDefaultSigPlacement();
  };

  // Draggable & resizable overlay handlers
  const startOverlayDrag = (
    e: React.PointerEvent,
    placement: SignaturePlacement,
    type: "move" | "resize",
  ) => {
    e.stopPropagation();
    setSelectedSigId(placement.id);
    setSelectedTextId(null);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragStateRef.current = {
      target: "sig",
      id: placement.id,
      type,
      startX: e.clientX,
      startY: e.clientY,
      startBox: { ...placement.rect },
    };
  };

  const startTextDrag = (e: React.PointerEvent, ann: TextAnnotation) => {
    if (editingTextId === ann.id) return;
    e.stopPropagation();
    setSelectedTextId(ann.id);
    setSelectedSigId(null);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragStateRef.current = {
      target: "text",
      id: ann.id,
      startX: e.clientX,
      startY: e.clientY,
      startPos: { x: ann.x, y: ann.y },
    };
  };

  const onOverlayMove = (e: React.PointerEvent) => {
    const drag = dragStateRef.current;
    const stage = stageRef.current;
    if (!drag || !stage) return;
    const rect = stage.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const dx = (e.clientX - drag.startX) / rect.width;
    const dy = (e.clientY - drag.startY) / rect.height;

    if (drag.target === "text") {
      const nextX = Math.max(0, Math.min(0.95, drag.startPos.x + dx));
      const nextY = Math.max(0, Math.min(0.96, drag.startPos.y + dy));
      setTextAnnotations((prev) =>
        prev.map((item) =>
          item.id === drag.id ? { ...item, x: nextX, y: nextY } : item,
        ),
      );
      return;
    }

    const nextRect: NormalizedRect =
      drag.type === "move"
        ? {
          ...drag.startBox,
          x: Math.max(0, Math.min(1 - drag.startBox.w, drag.startBox.x + dx)),
          y: Math.max(0, Math.min(1 - drag.startBox.h, drag.startBox.y + dy)),
        }
        : {
          ...drag.startBox,
          w: Math.max(
            0.08,
            Math.min(1 - drag.startBox.x, drag.startBox.w + dx),
          ),
          h: Math.max(
            0.04,
            Math.min(1 - drag.startBox.y, drag.startBox.h + dy),
          ),
        };

    setSigPlacements((prev) =>
      prev.map((p) => (p.id === drag.id ? { ...p, rect: nextRect } : p)),
    );
  };

  const endOverlayDrag = () => {
    dragStateRef.current = null;
  };

  const handleAddText = () => {
    const trimmed = draftText.trim();
    if (!trimmed) {
      toast.error("Please enter the text you want to place on the document.");
      return;
    }
    const pageCount = textAnnotations.filter(
      (t) => t.page === currentPage,
    ).length;
    const id = `txt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const newAnn: TextAnnotation = {
      id,
      page: currentPage,
      text: trimmed,
      x: 0.38,
      y: Math.min(0.85, 0.36 + (pageCount % 6) * 0.055),
      fontSizePt: draftFontSize,
      color: draftColor,
    };
    setTextAnnotations((prev) => [...prev, newAnn]);
    setSelectedTextId(id);
    setDraftText("");
  };

  const updateTextAnnotation = (
    id: string,
    patch: Partial<Omit<TextAnnotation, "id" | "page">>,
  ) => {
    setTextAnnotations((prev) =>
      prev.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    );
  };

  const removeTextAnnotation = (id: string) => {
    setTextAnnotations((prev) => prev.filter((item) => item.id !== id));
    if (selectedTextId === id) setSelectedTextId(null);
    if (editingTextId === id) setEditingTextId(null);
  };

  const removeSigPlacement = (id: string) => {
    setSigPlacements((prev) => prev.filter((item) => item.id !== id));
    if (selectedSigId === id) setSelectedSigId(null);
  };

  const handleCopy = React.useCallback(() => {
    if (selectedTextId) {
      const ann = textAnnotations.find((t) => t.id === selectedTextId);
      if (!ann) return;
      setCopiedItem({
        kind: "text",
        data: {
          text: ann.text,
          x: ann.x,
          y: ann.y,
          fontSizePt: ann.fontSizePt,
          color: ann.color,
        },
        sourcePage: ann.page,
      });
      navigator.clipboard?.writeText(ann.text).catch(() => { });
      toast.success("Text copied");
      return;
    }

    const targetSig =
      (selectedSigId
        ? sigPlacements.find((s) => s.id === selectedSigId)
        : undefined) ?? sigPlacements.find((s) => s.page === currentPage);

    if (targetSig) {
      setCopiedItem({
        kind: "sig",
        rect: { ...targetSig.rect },
        sourcePage: targetSig.page,
      });
      toast.success("Signature copied");
      return;
    }

    toast.error("Select a text box or signature to copy.");
  }, [selectedTextId, selectedSigId, textAnnotations, sigPlacements, currentPage]);

  const handlePaste = React.useCallback(async () => {
    if (copiedItem?.kind === "sig") {
      if (!sigPreviewUrl || !sigBytes) {
        toast.error("Draw or upload a signature first.");
        return;
      }
      const samePage = copiedItem.sourcePage === currentPage;
      const rect = copiedItem.rect;
      const nextX = samePage
        ? Math.min(1 - rect.w, rect.x + 0.03)
        : rect.x;
      const nextY = samePage
        ? Math.min(1 - rect.h, rect.y + 0.04)
        : rect.y;
      const id = `sig-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setSigPlacements((prev) => [
        ...prev,
        { id, page: currentPage, rect: { ...rect, x: nextX, y: nextY } },
      ]);
      setSelectedSigId(id);
      setSelectedTextId(null);
      return;
    }

    if (copiedItem?.kind === "text") {
      const samePage = copiedItem.sourcePage === currentPage;
      const d = copiedItem.data;
      const nextX = samePage ? Math.min(0.92, d.x + 0.02) : d.x;
      const nextY = samePage ? Math.min(0.94, d.y + 0.035) : d.y;
      const id = `txt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setTextAnnotations((prev) => [
        ...prev,
        { ...d, id, page: currentPage, x: nextX, y: nextY },
      ]);
      setSelectedTextId(id);
      setSelectedSigId(null);
      return;
    }

    try {
      const clipText = (await navigator.clipboard?.readText())?.trim();
      if (clipText) {
        const pageCount = textAnnotations.filter(
          (t) => t.page === currentPage,
        ).length;
        const id = `txt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        setTextAnnotations((prev) => [
          ...prev,
          {
            id,
            page: currentPage,
            text: clipText,
            x: 0.38,
            y: Math.min(0.85, 0.36 + (pageCount % 6) * 0.055),
            fontSizePt: draftFontSize,
            color: draftColor,
          },
        ]);
        setSelectedTextId(id);
        setSelectedSigId(null);
        return;
      }
    } catch {
      // Clipboard permission may be denied; fall through to message
    }

    toast.error("Nothing copied yet. Select an item and click Copy first.");
  }, [
    copiedItem,
    currentPage,
    sigPreviewUrl,
    sigBytes,
    textAnnotations,
    draftFontSize,
    draftColor,
  ]);

  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;

      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "c") {
        e.preventDefault();
        handleCopy();
      } else if (mod && e.key.toLowerCase() === "v") {
        e.preventDefault();
        void handlePaste();
      } else if (e.key === "Delete" || e.key === "Backspace") {
        if (selectedTextId) {
          e.preventDefault();
          removeTextAnnotation(selectedTextId);
        } else if (selectedSigId && sigPlacements.length > 1) {
          e.preventDefault();
          removeSigPlacement(selectedSigId);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    handleCopy,
    handlePaste,
    selectedTextId,
    selectedSigId,
    sigPlacements.length,
  ]);

  const uploadBlob = async (
    blob: Blob,
    fileName: string,
    contentType: string,
  ): Promise<string> => {
    const presign = await apiFetch(`${API_BASE_URL}/api/uploads/presigned-url`, {
      method: "POST",
      body: JSON.stringify({ fileName, contentType, bucket: "uploads" }),
    });
    const putRes = await fetch(presign.signedUrl, {
      method: "PUT",
      headers: { "Content-Type": contentType },
      body: blob,
    });
    if (!putRes.ok) throw new Error("Failed to upload signed document.");
    return presign.publicUrl as string;
  };

  const handleApplyAndSubmit = async () => {
    if (!sigBytes || sigPlacements.length === 0 || !docBytes) {
      toast.error("Please draw or upload your signature first.");
      return;
    }
    setIsProcessing(true);
    try {
      if (isPdf) {
        const pdfDoc = await PDFDocument.load(docBytes);
        const pages = pdfDoc.getPages();

        const embeddedSig = sigBytes.isPng
          ? await pdfDoc.embedPng(sigBytes.bytes)
          : await pdfDoc.embedJpg(sigBytes.bytes);

        for (const placement of sigPlacements) {
          const pageIdx = Math.min(
            Math.max(placement.page - 1, 0),
            pages.length - 1,
          );
          const targetPage = pages[pageIdx];
          const { width, height } = targetPage.getSize();
          const r = placement.rect;

          targetPage.drawImage(embeddedSig, {
            x: r.x * width,
            y: height - (r.y + r.h) * height,
            width: r.w * width,
            height: r.h * height,
          });
        }

        if (textAnnotations.length > 0) {
          const helvetica = await pdfDoc.embedFont(StandardFonts.Helvetica);
          for (const ann of textAnnotations) {
            if (!ann.text.trim()) continue;
            const pageIdx = Math.min(Math.max(ann.page - 1, 0), pages.length - 1);
            const p = pages[pageIdx];
            const pSize = p.getSize();
            const scaledFontSize = (ann.fontSizePt / 792) * pSize.height;
            p.drawText(ann.text, {
              x: ann.x * pSize.width,
              y: pSize.height - ann.y * pSize.height - scaledFontSize * 0.85,
              size: scaledFontSize,
              font: helvetica,
              color: hexToRgbTuple(ann.color),
            });
          }
        }

        const outBytes = await pdfDoc.save();
        const pdfBlob = new Blob([new Uint8Array(outBytes)], {
          type: "application/pdf",
        });
        const uploadedUrl = await uploadBlob(
          pdfBlob,
          `signed-lease-${Date.now()}.pdf`,
          "application/pdf",
        );
        await onSignedUrlReady(uploadedUrl);
      } else {
        const baseBlob = new Blob([new Uint8Array(docBytes)]);
        const baseImg = await createImageBitmap(baseBlob);
        const sigBlob = new Blob([new Uint8Array(sigBytes.bytes)], {
          type: sigBytes.isPng ? "image/png" : "image/jpeg",
        });
        const sigImg = await createImageBitmap(sigBlob);

        const outCanvas = document.createElement("canvas");
        outCanvas.width = baseImg.width;
        outCanvas.height = baseImg.height;
        const ctx = outCanvas.getContext("2d");
        if (!ctx) throw new Error("Canvas unavailable.");

        ctx.drawImage(baseImg, 0, 0);
        for (const placement of sigPlacements) {
          const r = placement.rect;
          ctx.drawImage(
            sigImg,
            r.x * baseImg.width,
            r.y * baseImg.height,
            r.w * baseImg.width,
            r.h * baseImg.height,
          );
        }

        for (const ann of textAnnotations) {
          if (!ann.text.trim()) continue;
          const scaledFontSize = (ann.fontSizePt / 792) * baseImg.height;
          ctx.font = `${scaledFontSize}px Helvetica, Arial, sans-serif`;
          ctx.fillStyle = ann.color;
          ctx.textBaseline = "top";
          ctx.fillText(
            ann.text,
            ann.x * baseImg.width,
            ann.y * baseImg.height,
          );
        }

        const outBlob = await new Promise<Blob | null>((resolve) =>
          outCanvas.toBlob(resolve, "image/png"),
        );
        if (!outBlob) throw new Error("Failed to export signed image.");

        const uploadedUrl = await uploadBlob(
          outBlob,
          `signed-lease-${Date.now()}.png`,
          "image/png",
        );
        await onSignedUrlReady(uploadedUrl);
      }
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : "Failed to apply signature",
      );
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] bg-zinc-950/95 backdrop-blur-sm flex flex-col text-white">
      {/* Top Bar */}
      <div className="h-14 px-4 sm:px-6 border-b border-zinc-800 flex items-center justify-between gap-3 shrink-0 bg-zinc-950">
        <div>
          <h3 className="text-sm font-bold">
            Sign &amp; Type on the Document
          </h3>
          <p className="text-[11px] text-zinc-400">
            Draw or upload your signature, or type text (names, dates,
            addresses) and drag items anywhere on the page.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={isProcessing}
            className="px-3.5 py-1.5 rounded-lg border border-zinc-700 text-xs font-semibold hover:bg-zinc-800 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!sigBytes || loadingDoc || isProcessing}
            onClick={handleApplyAndSubmit}
            className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
          >
            {isProcessing
              ? "Saving & Returning..."
              : "Save & Return to Manager"}
          </button>
        </div>
      </div>

      {/* Main Split: Left Signature Tools + Right Interactive Page */}
      <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
        {/* Left Controls */}
        <div className="w-full lg:w-80 border-b lg:border-b-0 lg:border-r border-zinc-800 p-4 space-y-4 bg-zinc-900/60 shrink-0 overflow-y-auto">
          <div className="flex gap-1 bg-zinc-950 p-1 rounded-xl border border-zinc-800">
            <button
              type="button"
              onClick={() => setMode("draw")}
              className={`flex-1 py-2 text-[11px] font-bold rounded-lg transition-colors cursor-pointer ${mode === "draw"
                ? "bg-blue-600 text-white"
                : "text-zinc-400 hover:text-white"
                }`}
            >
              Draw
            </button>
            <button
              type="button"
              onClick={() => setMode("upload")}
              className={`flex-1 py-2 text-[11px] font-bold rounded-lg transition-colors cursor-pointer ${mode === "upload"
                ? "bg-blue-600 text-white"
                : "text-zinc-400 hover:text-white"
                }`}
            >
              Upload
            </button>
            <button
              type="button"
              onClick={() => setMode("text")}
              className={`flex-1 py-2 text-[11px] font-bold rounded-lg transition-colors cursor-pointer ${mode === "text"
                ? "bg-blue-600 text-white"
                : "text-zinc-400 hover:text-white"
                }`}
            >
              Type Text
            </button>
          </div>

          {mode === "draw" ? (
            <div className="space-y-2">
              <div className="bg-white rounded-xl border border-zinc-700 overflow-hidden">
                <canvas
                  ref={drawCanvasRef}
                  width={360}
                  height={150}
                  onPointerDown={handleDrawDown}
                  onPointerMove={handleDrawMove}
                  onPointerUp={handleDrawUp}
                  onPointerCancel={handleDrawUp}
                  className="w-full h-36 touch-none cursor-crosshair block"
                />
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-zinc-400">
                  {hasDrawn ? "Drag box on document →" : "Draw above"}
                </span>
                <button
                  type="button"
                  onClick={clearDrawn}
                  className="text-zinc-300 hover:text-white underline cursor-pointer"
                >
                  Clear
                </button>
              </div>
            </div>
          ) : mode === "upload" ? (
            <div className="space-y-2">
              <input
                type="file"
                accept="image/png,image/jpeg"
                onChange={handleFileChange}
                className="w-full text-xs file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-bold file:bg-blue-600 file:text-white hover:file:bg-blue-700 file:cursor-pointer cursor-pointer border border-zinc-800 rounded-xl p-2 bg-zinc-950"
              />
              <p className="text-[11px] text-zinc-400">
                Once uploaded, drag &amp; resize it directly on the document.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="space-y-2">
                <label className="block text-[11px] font-semibold text-zinc-300">
                  Add Text to Page {currentPage}
                </label>
                <input
                  type="text"
                  value={draftText}
                  onChange={(e) => setDraftText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddText();
                    }
                  }}
                  placeholder="Type name, address, date..."
                  className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                />
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1">
                    {[10, 13, 16, 20].map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => setDraftFontSize(sz)}
                        className={`px-2 py-1 rounded text-[11px] font-semibold border cursor-pointer ${draftFontSize === sz
                          ? "bg-blue-600 border-blue-500 text-white"
                          : "bg-zinc-950 border-zinc-700 text-zinc-400 hover:text-white"
                          }`}
                      >
                        {sz}pt
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {(["#0f172a", "#1d4ed8"] as const).map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setDraftColor(c)}
                        title={c === "#0f172a" ? "Black ink" : "Blue ink"}
                        style={{ backgroundColor: c }}
                        className={`w-5 h-5 rounded-full border-2 cursor-pointer ${draftColor === c
                          ? "border-white scale-110"
                          : "border-zinc-600"
                          }`}
                      />
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleAddText}
                  className="w-full py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-xs font-bold text-white cursor-pointer"
                >
                  + Place Text on Document
                </button>
              </div>

              {(() => {
                const selected = textAnnotations.find(
                  (t) => t.id === selectedTextId,
                );
                if (!selected) return null;
                return (
                  <div className="pt-3 border-t border-zinc-800 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold text-blue-400">
                        Selected Text (Page {selected.page})
                      </span>
                      <button
                        type="button"
                        onClick={() => removeTextAnnotation(selected.id)}
                        className="text-[11px] text-red-400 hover:text-red-300 font-semibold cursor-pointer"
                      >
                        Delete
                      </button>
                    </div>
                    <input
                      type="text"
                      value={selected.text}
                      onChange={(e) =>
                        updateTextAnnotation(selected.id, {
                          text: e.target.value,
                        })
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-700 text-xs text-white focus:outline-none focus:border-blue-500"
                    />
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1">
                        {[10, 13, 16, 20].map((sz) => (
                          <button
                            key={sz}
                            type="button"
                            onClick={() =>
                              updateTextAnnotation(selected.id, {
                                fontSizePt: sz,
                              })
                            }
                            className={`px-2 py-0.5 rounded text-[10px] font-semibold border cursor-pointer ${selected.fontSizePt === sz
                              ? "bg-blue-600 border-blue-500 text-white"
                              : "bg-zinc-950 border-zinc-700 text-zinc-400"
                              }`}
                          >
                            {sz}pt
                          </button>
                        ))}
                      </div>
                      <div className="flex items-center gap-1.5">
                        {(["#0f172a", "#1d4ed8"] as const).map((c) => (
                          <button
                            key={c}
                            type="button"
                            onClick={() =>
                              updateTextAnnotation(selected.id, { color: c })
                            }
                            style={{ backgroundColor: c }}
                            className={`w-4 h-4 rounded-full border-2 cursor-pointer ${selected.color === c
                              ? "border-white"
                              : "border-zinc-600"
                              }`}
                          />
                        ))}
                      </div>
                    </div>
                  </div>
                );
              })()}

              <p className="text-[11px] text-zinc-400">
                Drag any placed text on the page to position it, or double-click
                it to edit inline.
              </p>
            </div>
          )}

          {isPdf && numPages > 1 && (
            <div className="pt-3 border-t border-zinc-800 flex items-center justify-between">
              <button
                type="button"
                disabled={currentPage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="px-2.5 py-1 rounded-lg border border-zinc-700 text-xs font-bold disabled:opacity-40 cursor-pointer"
              >
                Prev
              </button>
              <span className="text-xs font-semibold text-zinc-300">
                Page {currentPage} of {numPages}
              </span>
              <button
                type="button"
                disabled={currentPage >= numPages}
                onClick={() => setCurrentPage((p) => Math.min(numPages, p + 1))}
                className="px-2.5 py-1 rounded-lg border border-zinc-700 text-xs font-bold disabled:opacity-40 cursor-pointer"
              >
                Next
              </button>
            </div>
          )}

          {/* Copy & Paste Controls */}
          <div className="pt-3 border-t border-zinc-800 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-zinc-400">
              <span className="font-semibold text-zinc-300">
                Copy &amp; Paste
              </span>
              <span>Ctrl+C / Ctrl+V</span>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleCopy}
                disabled={!selectedTextId && !selectedSigId && sigPlacements.length === 0}
                className="flex-1 py-1.5 rounded-lg border border-zinc-700 bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 text-xs font-semibold text-zinc-200 cursor-pointer"
              >
                Copy
              </button>
              <button
                type="button"
                onClick={() => void handlePaste()}
                className="flex-1 py-1.5 rounded-lg border border-zinc-700 bg-zinc-950 hover:bg-zinc-800 text-xs font-semibold text-zinc-200 cursor-pointer"
              >
                Paste
              </button>
              <button
                type="button"
                disabled={!selectedTextId && !selectedSigId}
                onClick={() => {
                  if (selectedTextId) {
                    removeTextAnnotation(selectedTextId);
                  } else if (selectedSigId) {
                    removeSigPlacement(selectedSigId);
                  }
                }}
                className="px-2.5 py-1.5 rounded-lg border border-red-900/60 bg-red-950/30 hover:bg-red-900/40 disabled:opacity-40 text-xs font-semibold text-red-400 cursor-pointer"
              >
                Delete
              </button>
            </div>
          </div>
        </div>

        {/* Right Interactive Document Stage */}
        <div className="flex-1 overflow-auto flex items-start justify-center p-4 sm:p-8">
          {loadingDoc ? (
            <div className="my-auto text-xs text-zinc-400">
              Loading document...
            </div>
          ) : (
            <div
              ref={stageRef}
              onPointerDown={() => setEditingTextId(null)}
              onPointerMove={onOverlayMove}
              onPointerUp={endOverlayDrag}
              onPointerCancel={endOverlayDrag}
              className="relative inline-block shadow-2xl border border-zinc-700 bg-white select-none"
            >
              {isPdf ? (
                <canvas
                  ref={pageCanvasRef}
                  className="max-w-full h-auto block"
                />
              ) : (
                <img
                  src={resolvedDocUrl}
                  alt="Document page"
                  onLoad={() => {
                    if (stageRef.current) {
                      setStageHeight(stageRef.current.clientHeight || 792);
                    }
                  }}
                  className="max-w-full max-h-[78vh] block"
                />
              )}

              {/* Draggable & Editable Text Annotations */}
              {textAnnotations
                .filter((ann) => ann.page === currentPage)
                .map((ann) => {
                  const isSelected = selectedTextId === ann.id;
                  const isEditing = editingTextId === ann.id;
                  const fontSizePx = (ann.fontSizePt / 792) * stageHeight;
                  return (
                    <div
                      key={ann.id}
                      onPointerDown={(e) => startTextDrag(e, ann)}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        setSelectedTextId(ann.id);
                        setEditingTextId(ann.id);
                        setMode("text");
                      }}
                      style={{
                        left: `${ann.x * 100}%`,
                        top: `${ann.y * 100}%`,
                        fontSize: `${fontSizePx}px`,
                        lineHeight: 1.15,
                        color: ann.color,
                      }}
                      className={`absolute px-1 py-0.5 rounded whitespace-nowrap cursor-move touch-none font-sans ${isSelected
                        ? "border border-blue-500 bg-blue-500/10"
                        : "border border-dashed border-zinc-400/70 hover:border-blue-400"
                        }`}
                    >
                      {isEditing ? (
                        <input
                          type="text"
                          autoFocus
                          value={ann.text}
                          onPointerDown={(e) => e.stopPropagation()}
                          onChange={(e) =>
                            updateTextAnnotation(ann.id, {
                              text: e.target.value,
                            })
                          }
                          onBlur={() => setEditingTextId(null)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === "Escape") {
                              setEditingTextId(null);
                            }
                          }}
                          style={{
                            fontSize: `${fontSizePx}px`,
                            color: ann.color,
                          }}
                          className="bg-white/95 outline-none min-w-[120px] px-0.5 rounded"
                        />
                      ) : (
                        <span>{ann.text}</span>
                      )}
                      {isSelected && !isEditing && (
                        <button
                          type="button"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            removeTextAnnotation(ann.id);
                          }}
                          title="Remove text"
                          className="absolute -top-2.5 -right-2.5 w-4 h-4 rounded-full bg-red-600 text-white text-[10px] leading-none flex items-center justify-center shadow cursor-pointer"
                        >
                          ×
                        </button>
                      )}
                    </div>
                  );
                })}

              {/* Draggable & Resizable Signature Boxes */}
              {sigPreviewUrl &&
                sigPlacements
                  .filter((placement) => placement.page === currentPage)
                  .map((placement) => {
                    const isSigSelected = selectedSigId === placement.id;
                    const r = placement.rect;
                    return (
                      <div
                        key={placement.id}
                        onPointerDown={(e) =>
                          startOverlayDrag(e, placement, "move")
                        }
                        style={{
                          left: `${r.x * 100}%`,
                          top: `${r.y * 100}%`,
                          width: `${r.w * 100}%`,
                          height: `${r.h * 100}%`,
                        }}
                        className={`absolute border-2 cursor-move touch-none ${isSigSelected
                          ? "border-blue-500 bg-blue-500/10"
                          : "border-blue-400/80 bg-blue-500/5"
                          }`}
                      >
                        <img
                          src={sigPreviewUrl}
                          alt="Signature"
                          draggable={false}
                          className="w-full h-full object-contain pointer-events-none"
                        />
                        {/* Corner handles */}
                        <span className="absolute -top-1.5 -left-1.5 w-3 h-3 bg-blue-500 border border-white rounded-xs pointer-events-none" />
                        <span className="absolute -bottom-1.5 -left-1.5 w-3 h-3 bg-blue-500 border border-white rounded-xs pointer-events-none" />
                        {sigPlacements.length > 1 ? (
                          <button
                            type="button"
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              removeSigPlacement(placement.id);
                            }}
                            title="Remove signature copy"
                            className="absolute -top-2 -right-2 w-4 h-4 rounded-full bg-red-600 text-white text-[10px] leading-none flex items-center justify-center shadow cursor-pointer"
                          >
                            ×
                          </button>
                        ) : (
                          <span className="absolute -top-1.5 -right-1.5 w-3 h-3 bg-blue-500 border border-white rounded-xs pointer-events-none" />
                        )}
                        {/* Bottom-right resize handle */}
                        <span
                          onPointerDown={(e) =>
                            startOverlayDrag(e, placement, "resize")
                          }
                          className="absolute -bottom-1.5 -right-1.5 w-3.5 h-3.5 bg-blue-600 border border-white rounded-xs cursor-nwse-resize"
                          title="Drag to resize"
                        />
                      </div>
                    );
                  })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
