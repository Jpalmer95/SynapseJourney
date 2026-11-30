import { useState, useRef, useEffect, useCallback } from "react";
import { motion } from "framer-motion";
import {
  X,
  PenTool,
  Highlighter,
  Eraser,
  Undo2,
  Redo2,
  Trash2,
  Download,
  FileText,
  StickyNote,
  Columns2,
  Maximize2,
  Minimize2,
  Sparkles,
  Grid3X3,
  CircleDot,
  Square,
  Plus,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";

export interface CourseScratchSheetProps {
  topicId: number;
  topicTitle: string;
  activeUnitTitle?: string;
  onClose: () => void;
  /** Optional bridge to send current scratch notes into the AI Tutor */
  onSendToTutor?: (text: string) => void;
}

type ScratchTab = "split" | "notes" | "doodle";
type DrawTool = "pen" | "highlighter" | "eraser";
type PaperStyle = "blank" | "dots" | "grid";

const PEN_COLORS = [
  { id: "ink", label: "White / Ink", value: "#f8fafc" },
  { id: "cyan", label: "Cyan", value: "#22d3ee" },
  { id: "amber", label: "Amber", value: "#fbbf24" },
  { id: "emerald", label: "Emerald", value: "#34d399" },
  { id: "violet", label: "Violet", value: "#a78bfa" },
  { id: "rose", label: "Rose", value: "#fb7185" },
];

const STROKE_SIZES = [
  { id: "sm", label: "S", width: 2 },
  { id: "md", label: "M", width: 4 },
  { id: "lg", label: "L", width: 8 },
];

const CANVAS_W = 1200;
const CANVAS_H = 840;
const MAX_HISTORY = 25;

export function CourseScratchSheet({
  topicId,
  topicTitle,
  activeUnitTitle,
  onClose,
  onSendToTutor,
}: CourseScratchSheetProps) {
  const { toast } = useToast();
  const notesKey = `synapse_scratch_notes_${topicId}`;
  const sketchKey = `synapse_scratch_sketch_${topicId}`;
  const paperKey = `synapse_scratch_paper_${topicId}`;

  const [tab, setTab] = useState<ScratchTab>("split");
  const [expanded, setExpanded] = useState(false);
  const [notes, setNotes] = useState<string>(() => {
    try {
      return localStorage.getItem(notesKey) || "";
    } catch {
      return "";
    }
  });
  const [tool, setTool] = useState<DrawTool>("pen");
  const [color, setColor] = useState<string>(PEN_COLORS[0].value);
  const [strokeWidth, setStrokeWidth] = useState<number>(STROKE_SIZES[1].width);
  const [paperStyle, setPaperStyle] = useState<PaperStyle>(() => {
    try {
      const saved = localStorage.getItem(paperKey);
      if (saved === "blank" || saved === "dots" || saved === "grid") return saved;
    } catch {
      // ignore
    }
    return "dots";
  });
  const [lastSavedLabel, setLastSavedLabel] = useState<string>("Auto-saved locally");

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDrawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const historyRef = useRef<string[]>([]);
  const historyIdxRef = useRef<number>(-1);
  const [historyVersion, setHistoryVersion] = useState(0);

  // Sync notes when topic changes
  useEffect(() => {
    try {
      setNotes(localStorage.getItem(notesKey) || "");
    } catch {
      setNotes("");
    }
  }, [notesKey]);

  const persistNotes = (next: string) => {
    setNotes(next);
    try {
      localStorage.setItem(notesKey, next);
      setLastSavedLabel(`Saved ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`);
    } catch {
      // ignore quota errors
    }
  };

  const restoreImageToCanvas = useCallback((dataUrl: string | null) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!dataUrl) return;
    const img = new Image();
    img.onload = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    };
    img.src = dataUrl;
  }, []);

  const pushHistoryAndSave = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dataUrl = canvas.toDataURL("image/png");
    const trimmed = historyRef.current.slice(0, historyIdxRef.current + 1);
    trimmed.push(dataUrl);
    if (trimmed.length > MAX_HISTORY) {
      trimmed.shift();
    }
    historyRef.current = trimmed;
    historyIdxRef.current = trimmed.length - 1;
    setHistoryVersion((v) => v + 1);

    try {
      localStorage.setItem(sketchKey, dataUrl);
      setLastSavedLabel(`Saved ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`);
    } catch {
      // ignore localStorage quota errors
    }
  }, [sketchKey]);

  // Hydrate canvas whenever canvas mounts (e.g. switching from "notes" back to "doodle" or "split")
  useEffect(() => {
    if (tab === "notes") return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(sketchKey);
    } catch {
      saved = null;
    }
    if (saved) {
      restoreImageToCanvas(saved);
      if (historyRef.current.length === 0) {
        historyRef.current = [saved];
        historyIdxRef.current = 0;
        setHistoryVersion((v) => v + 1);
      }
    } else if (historyRef.current.length === 0) {
      const empty = canvas.toDataURL("image/png");
      historyRef.current = [empty];
      historyIdxRef.current = 0;
      setHistoryVersion((v) => v + 1);
    } else if (historyIdxRef.current >= 0) {
      restoreImageToCanvas(historyRef.current[historyIdxRef.current]);
    }
  }, [tab, sketchKey, restoreImageToCanvas]);

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(e.pointerId);
    isDrawingRef.current = true;
    const pt = getCanvasPoint(e);
    lastPointRef.current = pt;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.save();
    if (tool === "eraser") {
      ctx.globalCompositeOperation = "destination-out";
      ctx.fillStyle = "rgba(0,0,0,1)";
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, strokeWidth * 2.5, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = tool === "highlighter" ? 0.32 : 1;
      ctx.fillStyle = color;
      ctx.beginPath();
      const radius = tool === "highlighter" ? strokeWidth * 2.4 : strokeWidth / 2;
      ctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    const canvas = canvasRef.current;
    if (!canvas || !lastPointRef.current) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const pt = getCanvasPoint(e);

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (tool === "eraser") {
      ctx.globalCompositeOperation = "destination-out";
      ctx.strokeStyle = "rgba(0,0,0,1)";
      ctx.lineWidth = strokeWidth * 5;
    } else {
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = tool === "highlighter" ? 0.25 : 1;
      ctx.strokeStyle = color;
      ctx.lineWidth = tool === "highlighter" ? strokeWidth * 4.5 : strokeWidth;
    }
    ctx.beginPath();
    ctx.moveTo(lastPointRef.current.x, lastPointRef.current.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    ctx.restore();

    lastPointRef.current = pt;
  };

  const handlePointerUp = () => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    lastPointRef.current = null;
    pushHistoryAndSave();
  };

  const canUndo = historyVersion >= 0 && historyIdxRef.current > 0;
  const canRedo = historyVersion >= 0 && historyIdxRef.current < historyRef.current.length - 1;

  const handleUndo = () => {
    if (!canUndo) return;
    historyIdxRef.current -= 1;
    const prev = historyRef.current[historyIdxRef.current];
    restoreImageToCanvas(prev);
    try {
      localStorage.setItem(sketchKey, prev);
    } catch {
      // ignore
    }
    setHistoryVersion((v) => v + 1);
  };

  const handleRedo = () => {
    if (!canRedo) return;
    historyIdxRef.current += 1;
    const next = historyRef.current[historyIdxRef.current];
    restoreImageToCanvas(next);
    try {
      localStorage.setItem(sketchKey, next);
    } catch {
      // ignore
    }
    setHistoryVersion((v) => v + 1);
  };

  const handleClearCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    pushHistoryAndSave();
    toast({ title: "Canvas cleared", description: "You can still Undo if you cleared by mistake." });
  };

  const handlePaperStyle = (next: PaperStyle) => {
    setPaperStyle(next);
    try {
      localStorage.setItem(paperKey, next);
    } catch {
      // ignore
    }
  };

  const handleInsertUnitTag = () => {
    const label = activeUnitTitle ? `\n## [${activeUnitTitle}]\n- ` : `\n## [Note — ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}]\n- `;
    persistNotes((notes ? notes.trimEnd() + "\n" : "") + label.trimStart());
  };

  const handleExportSketchPng = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    // Composite over a dark slate background so white ink exports cleanly
    const out = document.createElement("canvas");
    out.width = canvas.width;
    out.height = canvas.height;
    const ctx = out.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#0b1120";
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(canvas, 0, 0);

    const safeTitle = topicTitle.replace(/[^a-zA-Z0-9-_]+/g, "-").slice(0, 50);
    const a = document.createElement("a");
    a.href = out.toDataURL("image/png");
    a.download = `${safeTitle}-Scratch-Sketch.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    toast({ title: "Sketch downloaded (.png)" });
  };

  const handleExportNotesMd = () => {
    const safeTitle = topicTitle.replace(/[^a-zA-Z0-9-_]+/g, "-").slice(0, 50);
    const md = `# Scratch Sheet — ${topicTitle}\n_Exported ${new Date().toLocaleDateString()}_\n\n${notes.trim() || "_(Empty scratch pad)_"}\n`;
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${safeTitle}-Scratch-Notes.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast({ title: "Scratch notes downloaded (.md)" });
  };

  const paperBgStyle: React.CSSProperties =
    paperStyle === "dots"
      ? {
          backgroundImage: "radial-gradient(rgba(148, 163, 184, 0.28) 1.2px, transparent 1.2px)",
          backgroundSize: "22px 22px",
        }
      : paperStyle === "grid"
      ? {
          backgroundImage:
            "linear-gradient(to right, rgba(148, 163, 184, 0.14) 1px, transparent 1px), linear-gradient(to bottom, rgba(148, 163, 184, 0.14) 1px, transparent 1px)",
          backgroundSize: "24px 24px",
        }
      : {};

  const wordCount = (notes.trim().match(/\S+/g) || []).length;

  return (
    <motion.div
      className={cn(
        "fixed inset-0 z-50 md:inset-auto md:right-0 md:top-0 md:bottom-0 w-full max-w-full bg-background border-l border-border shadow-2xl flex flex-col overflow-hidden transition-[width] duration-200",
        expanded ? "md:w-[82vw] lg:w-[76vw]" : "md:w-[500px] lg:w-[580px]",
      )}
      initial={{ x: "100%" }}
      animate={{ x: 0 }}
      exit={{ x: "100%" }}
      transition={{ type: "spring", stiffness: 300, damping: 30 }}
      data-testid="panel-course-scratch-sheet"
    >
      {/* Header */}
      <header className="border-b border-border bg-gradient-to-b from-amber-500/10 via-background to-background px-4 pt-3.5 pb-3 space-y-2.5 shrink-0">
        <div className="flex items-start justify-between gap-2 min-w-0">
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <div className="p-2 rounded-xl border border-amber-500/40 bg-amber-500/15 shrink-0 mt-0.5">
              <StickyNote className="h-4 w-4 text-amber-500" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <h2 className="font-semibold text-sm leading-tight">Course Scratch Sheet</h2>
                <Badge variant="outline" className="text-[10px] h-4 px-1.5 border-amber-500/40 text-amber-500">
                  Free-Form Space
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground truncate mt-0.5" title={topicTitle}>
                {activeUnitTitle ? `${topicTitle} · ${activeUnitTitle}` : topicTitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <Button
              variant="ghost"
              size="icon"
              className="hidden md:inline-flex h-8 w-8 text-muted-foreground hover:text-foreground"
              onClick={() => setExpanded((v) => !v)}
              title={expanded ? "Compact side panel" : "Expand wide workspace"}
              data-testid="button-expand-scratch-sheet"
            >
              {expanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              onClick={onClose}
              aria-label="Close scratch sheet"
              data-testid="button-close-scratch-sheet"
            >
              <X className="h-5 w-5" />
            </Button>
          </div>
        </div>

        {/* Mode Tabs + Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center rounded-lg border border-border/80 bg-muted/40 p-0.5 gap-0.5">
            {(
              [
                { id: "split", label: "Split", icon: Columns2 },
                { id: "notes", label: "Notes", icon: FileText },
                { id: "doodle", label: "Doodle Pad", icon: PenTool },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={cn(
                    "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap",
                    tab === item.id
                      ? "bg-amber-500/20 text-amber-700 dark:text-amber-300 ring-1 ring-amber-500/40"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                  data-testid={`scratch-tab-${item.id}`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {onSendToTutor && notes.trim().length > 0 && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2 text-xs gap-1 border-primary/40 text-primary hover:bg-primary/10"
                onClick={() => onSendToTutor(notes.trim())}
                title="Send your scratch notes into the AI Tutor to discuss or refine"
                data-testid="button-scratch-send-to-tutor"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Ask Tutor</span>
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              className="h-7 px-2 text-xs gap-1"
              onClick={handleExportNotesMd}
              title="Download scratch notes as Markdown"
              data-testid="button-scratch-export-md"
            >
              <Download className="h-3 w-3" />
              <span>.md</span>
            </Button>
            {tab !== "notes" && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2 text-xs gap-1"
                onClick={handleExportSketchPng}
                title="Download doodle canvas as PNG"
                data-testid="button-scratch-export-png"
              >
                <Download className="h-3 w-3" />
                <span>.png</span>
              </Button>
            )}
          </div>
        </div>
      </header>

      {/* Main Workspace */}
      <div
        className={cn(
          "flex-1 min-h-0 flex flex-col overflow-hidden",
          tab === "split" && expanded && "md:flex-row",
        )}
      >
        {/* Notes Pane */}
        {(tab === "notes" || tab === "split") && (
          <div
            className={cn(
              "flex flex-col min-h-0 p-3.5 gap-2",
              tab === "notes"
                ? "flex-1"
                : expanded
                ? "h-[44%] md:h-auto md:w-[42%] border-b md:border-b-0 md:border-r border-border/70"
                : "h-[42%] border-b border-border/70",
            )}
          >
            <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground shrink-0">
              <span className="font-medium text-foreground">
                Free-Form Notes &amp; Rough Thinking
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleInsertUnitTag}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-border hover:border-amber-500/50 hover:text-foreground transition-colors"
                  title="Stamp the current lesson heading into your scratch notes"
                >
                  <Plus className="h-3 w-3" />
                  <span>{activeUnitTitle ? "Tag Lesson" : "Timestamp"}</span>
                </button>
                <span>{wordCount} words</span>
              </div>
            </div>
            <Textarea
              value={notes}
              onChange={(e) => persistNotes(e.target.value)}
              placeholder="Jot messy ideas, derivations, cross-industry connections, questions to test later, or half-formed hypotheses — everything auto-saves per course..."
              className="flex-1 min-h-0 resize-none font-mono text-xs leading-relaxed bg-muted/20 border-border/70 focus-visible:ring-amber-500/40"
              data-testid="textarea-course-scratch-notes"
            />
          </div>
        )}

        {/* Doodle Canvas Pane */}
        {(tab === "doodle" || tab === "split") && (
          <div className="flex-1 min-h-0 flex flex-col bg-slate-950/95">
            {/* Drawing Toolbar */}
            <div className="px-3 py-2 border-b border-border/70 bg-background/95 flex flex-wrap items-center justify-between gap-2 shrink-0">
              {/* Tools */}
              <div className="flex items-center gap-1">
                {(
                  [
                    { id: "pen", label: "Pen", icon: PenTool },
                    { id: "highlighter", label: "Highlight", icon: Highlighter },
                    { id: "eraser", label: "Eraser", icon: Eraser },
                  ] as const
                ).map((t) => {
                  const Icon = t.icon;
                  return (
                    <Button
                      key={t.id}
                      type="button"
                      variant={tool === t.id ? "secondary" : "ghost"}
                      size="sm"
                      onClick={() => setTool(t.id)}
                      className={cn(
                        "h-7 px-2 text-xs gap-1",
                        tool === t.id && "ring-1 ring-amber-500/50 text-amber-500",
                      )}
                      title={t.label}
                      data-testid={`scratch-tool-${t.id}`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">{t.label}</span>
                    </Button>
                  );
                })}
              </div>

              {/* Colors */}
              <div className="flex items-center gap-1.5">
                {PEN_COLORS.map((swatch) => (
                  <button
                    key={swatch.id}
                    type="button"
                    onClick={() => {
                      setColor(swatch.value);
                      if (tool === "eraser") setTool("pen");
                    }}
                    title={swatch.label}
                    className={cn(
                      "w-4 h-4 rounded-full border transition-transform",
                      color === swatch.value && tool !== "eraser"
                        ? "scale-125 ring-2 ring-white/80 border-transparent"
                        : "border-white/30 hover:scale-110",
                    )}
                    style={{ backgroundColor: swatch.value }}
                  />
                ))}
              </div>

              {/* Stroke sizes + Paper style + Undo/Redo/Clear */}
              <div className="flex items-center gap-1 flex-wrap">
                <div className="inline-flex items-center rounded border border-border/70 p-0.5 mr-1">
                  {STROKE_SIZES.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setStrokeWidth(s.width)}
                      className={cn(
                        "px-1.5 py-0.5 text-[10px] font-semibold rounded",
                        strokeWidth === s.width
                          ? "bg-primary text-primary-foreground"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                      title={`Stroke width ${s.label}`}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>

                <div className="inline-flex items-center rounded border border-border/70 p-0.5 mr-1">
                  {(
                    [
                      { id: "blank", icon: Square, label: "Blank paper" },
                      { id: "dots", icon: CircleDot, label: "Dot grid" },
                      { id: "grid", icon: Grid3X3, label: "Graph grid" },
                    ] as const
                  ).map((p) => {
                    const Icon = p.icon;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => handlePaperStyle(p.id)}
                        title={p.label}
                        className={cn(
                          "p-1 rounded",
                          paperStyle === p.id
                            ? "bg-secondary text-foreground"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        <Icon className="h-3 w-3" />
                      </button>
                    );
                  })}
                </div>

                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  disabled={!canUndo}
                  onClick={handleUndo}
                  title="Undo stroke"
                >
                  <Undo2 className="h-3.5 w-3.5" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  disabled={!canRedo}
                  onClick={handleRedo}
                  title="Redo stroke"
                >
                  <Redo2 className="h-3.5 w-3.5" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 text-muted-foreground hover:text-destructive"
                  onClick={handleClearCanvas}
                  title="Clear doodle canvas"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>

            {/* Interactive Canvas Area */}
            <div className="flex-1 min-h-0 relative overflow-hidden p-2">
              <div
                className="w-full h-full rounded-lg border border-slate-800 bg-slate-950 overflow-hidden relative"
                style={paperBgStyle}
              >
                <canvas
                  ref={canvasRef}
                  width={CANVAS_W}
                  height={CANVAS_H}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerCancel={handlePointerUp}
                  className="w-full h-full touch-none cursor-crosshair block"
                  data-testid="canvas-course-scratch-doodle"
                />
                <span className="pointer-events-none absolute bottom-2 right-2.5 text-[10px] text-slate-500 select-none">
                  Mouse, touch &amp; stylus ready · {lastSavedLabel}
                </span>
              </div>
            </div>
          </div>
        )}
      </div>
    </motion.div>
  );
}
