"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import type { FileEntry } from "@/lib/types";
import { apiFetch } from "@/components/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { FileGlyph } from "@/components/files/file-icons";
import { formatBytes, shortDateTime } from "@/components/format";
import { toast } from "@/components/ui/toaster";
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Maximize2,
  Minimize2,
  Pencil,
  RotateCcw,
  WrapText,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";

export interface FileViewerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  domain?: string;
  apiBase?: string;
  entry: FileEntry | null;
  currentPath: string;
  onEditRequested?: (entry: FileEntry) => void;
}

type ViewerType = "image" | "pdf" | "video" | "audio" | "text" | "binary";

function getViewerType(name: string): ViewerType {
  const lowerName = name.toLowerCase();
  const ext = lowerName.split(".").pop() || "";
  if (["png", "jpg", "jpeg", "gif", "svg", "webp", "ico", "bmp", "avif"].includes(ext)) {
    return "image";
  }
  if (ext === "pdf") {
    return "pdf";
  }
  if (["mp4", "webm", "ogv", "mov", "m4v"].includes(ext)) {
    return "video";
  }
  if (["mp3", "wav", "ogg", "aac", "flac", "m4a", "wma"].includes(ext)) {
    return "audio";
  }
  if (
    [
      "txt", "log", "md", "markdown", "php", "phtml", "js", "mjs", "cjs", "ts", "mts", "cts",
      "jsx", "tsx", "html", "htm", "css", "scss", "sass", "json", "json5", "jsonc", "jsonl",
      "xml", "svg", "py", "sh", "bash", "zsh", "sql", "env", "yaml", "yml", "ini", "conf",
      "cfg", "lock", "gitignore", "dockerfile", "htaccess", "properties", "toml", "c", "cpp",
      "h", "hpp", "go", "rs", "java", "editorconfig", "gitattributes", "dockerignore", "npmrc",
      "nvmrc", "csv", "tsv", "mod", "sum", "graphql", "gql", "prisma", "proto", "lua", "rb",
      "pl", "pm", "r", "swift", "kt", "kts", "dart", "rst", "adoc", "asciidoc", "vue",
      "svelte", "nginx", "service", "cson",
    ].includes(ext) ||
    lowerName.startsWith(".") ||
    lowerName === "dockerfile" ||
    lowerName === "containerfile" ||
    lowerName === ".htaccess" ||
    lowerName === "makefile" ||
    lowerName === "gnumakefile" ||
    lowerName === "artisan" ||
    lowerName === "license" ||
    lowerName === "licence" ||
    lowerName === "copying" ||
    lowerName === "readme" ||
    lowerName === "changelog" ||
    lowerName === "authors" ||
    lowerName === "contributing" ||
    lowerName === "gemfile" ||
    lowerName === "procfile" ||
    lowerName === "rakefile" ||
    lowerName === "caddyfile" ||
    lowerName === "vagrantfile" ||
    lowerName === "brewfile"
  ) {
    return "text";
  }
  return "binary";
}

export function FileViewer({
  open,
  onOpenChange,
  domain = "",
  apiBase,
  entry,
  currentPath,
  onEditRequested,
}: FileViewerProps) {
  const [textContent, setTextContent] = useState<string | null>(null);
  const [textLoading, setTextLoading] = useState(false);
  const [textFailed, setTextFailed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [wrapText, setWrapText] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [isFullWidth, setIsFullWidth] = useState(false);

  const filesBase = apiBase ?? `/api/sites/${encodeURIComponent(domain)}/files`;

  const fullPath = useMemo(() => {
    if (!entry) return "";
    if (currentPath === "") return entry.name;
    if (currentPath === "/") return `/${entry.name}`;
    return `${currentPath}/${entry.name}`;
  }, [entry, currentPath]);

  const viewerType = useMemo(() => {
    return entry ? getViewerType(entry.name) : "binary";
  }, [entry]);

  const rawUrl = useMemo(() => {
    if (!entry) return "";
    return `${filesBase}/download?path=${encodeURIComponent(fullPath)}&inline=true`;
  }, [filesBase, entry, fullPath]);

  const downloadUrl = useMemo(() => {
    if (!entry) return "";
    return `${filesBase}/download?path=${encodeURIComponent(fullPath)}`;
  }, [filesBase, entry, fullPath]);

  // Load text content when viewing text-based file
  useEffect(() => {
    if (!open || !entry || viewerType !== "text") {
      setTextContent(null);
      setTextLoading(false);
      setTextFailed(false);
      return;
    }

    let active = true;
    setTextLoading(true);
    setTextFailed(false);

    const contentUrl = `${filesBase}/content?path=${encodeURIComponent(fullPath)}`;
    apiFetch<{ content: string }>(contentUrl)
      .then((data) => {
        if (active) {
          setTextContent(data.content);
          toast.dismiss("file-viewer-preview-error");
        }
      })
      .catch((err) => {
        if (active) {
          setTextFailed(true);
          toast.error(err instanceof Error ? err.message : "Failed to load file preview", {
            id: "file-viewer-preview-error",
          });
        }
      })
      .finally(() => {
        if (active) setTextLoading(false);
      });

    return () => {
      active = false;
    };
  }, [open, entry, viewerType, filesBase, fullPath]);

  // Reset zoom on open
  useEffect(() => {
    if (open) {
      setZoom(1);
      setCopied(false);
    }
  }, [open]);

  const copyText = useCallback(() => {
    if (!textContent) return;
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(textContent)
        .then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        })
        .catch(() => {
          // Fallback if clipboard write permission is denied
          try {
            const textarea = document.createElement("textarea");
            textarea.value = textContent;
            textarea.style.position = "fixed";
            textarea.style.opacity = "0";
            document.body.appendChild(textarea);
            textarea.select();
            document.execCommand("copy");
            document.body.removeChild(textarea);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          } catch {
            // gracefully ignore if both methods fail
          }
        });
    }
  }, [textContent]);

  if (!entry) return null;

  const lines = textContent !== null ? textContent.split("\n") : [];

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm animate-in fade-in-0 duration-200" />
        <Dialog.Content
          className={`fixed left-1/2 top-1/2 z-50 flex max-h-[92vh] -translate-x-1/2 -translate-y-1/2 flex-col rounded-xl border border-border bg-card shadow-2xl transition-colors duration-200 focus:outline-none ${
            isFullWidth
              ? "w-[calc(100%-1.5rem)] h-[90vh]"
              : "w-[calc(100%-2rem)] max-w-5xl h-[85vh]"
          }`}
          aria-describedby="file-viewer-description"
        >
          {/* Header Bar */}
          <div className="flex shrink-0 items-center justify-between border-b border-border bg-muted/40 px-5 py-3">
            <div className="flex min-w-0 items-center gap-3">
              <FileGlyph name={entry.name} size={20} />
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Dialog.Title className="truncate font-mono text-sm font-medium text-foreground">
                    {entry.name}
                  </Dialog.Title>
                  <Badge variant="neutral" className="text-[10px] font-mono">
                    {viewerType}
                  </Badge>
                </div>
                <p id="file-viewer-description" className="truncate text-xs text-muted-foreground font-mono">
                  {fullPath.startsWith("/") ? fullPath : `/${fullPath}`} • {formatBytes(entry.sizeBytes)} • {shortDateTime(entry.modifiedAt)}
                </p>
              </div>
            </div>

            {/* Actions Bar */}
            <div className="flex items-center gap-1.5 shrink-0">
              {((viewerType === "text" && !textFailed) || entry.name.toLowerCase().endsWith(".svg")) && onEditRequested ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    onOpenChange(false);
                    onEditRequested(entry);
                  }}
                  className="gap-1.5 text-xs font-medium"
                >
                  <Pencil size={13} aria-hidden="true" />
                  Edit File
                </Button>
              ) : null}

              {viewerType === "text" && textContent !== null ? (
                <>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => setWrapText(!wrapText)}
                    title={wrapText ? "Disable Word Wrap" : "Enable Word Wrap"}
                    aria-label="Toggle word wrap"
                  >
                    <WrapText size={14} className={wrapText ? "text-brand" : "text-muted-foreground"} />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={copyText}
                    title="Copy Content"
                    aria-label="Copy file content"
                  >
                    {copied ? (
                      <Check size={14} className="text-emerald-500" />
                    ) : (
                      <Copy size={14} />
                    )}
                  </Button>
                </>
              ) : null}

              {viewerType === "image" ? (
                <>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => setZoom((z) => Math.max(0.25, z - 0.25))}
                    title="Zoom Out"
                    aria-label="Zoom out"
                  >
                    <ZoomOut size={14} />
                  </Button>
                  <span className="font-mono text-[11px] text-muted-foreground min-w-[3rem] text-center">
                    {Math.round(zoom * 100)}%
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => setZoom((z) => Math.min(4, z + 0.25))}
                    title="Zoom In"
                    aria-label="Zoom in"
                  >
                    <ZoomIn size={14} />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => setZoom(1)}
                    title="Reset Zoom"
                    aria-label="Reset zoom to 100%"
                  >
                    <RotateCcw size={13} />
                  </Button>
                </>
              ) : null}

              <a
                href={rawUrl}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-transparent text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                title="Open Raw in New Tab"
                aria-label="Open in new browser tab"
              >
                <ExternalLink size={14} />
              </a>

              <a
                href={downloadUrl}
                download={entry.name}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-transparent text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                title="Download"
                aria-label="Download file"
              >
                <Download size={14} />
              </a>

              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={() => setIsFullWidth(!isFullWidth)}
                title={isFullWidth ? "Restore Size" : "Maximize"}
                aria-label="Toggle full width"
              >
                {isFullWidth ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              </Button>

              <Dialog.Close asChild>
                <button
                  type="button"
                  className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                  aria-label="Close"
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </Dialog.Close>
            </div>
          </div>

          {/* Body Preview Area */}
          <div className="flex-1 min-h-0 overflow-auto bg-[#0d1117] text-slate-200">
            {viewerType === "image" ? (
              <div
                className="flex min-h-full items-center justify-center p-6"
                style={{
                  backgroundImage: `radial-gradient(#1f2937 1px, transparent 1px)`,
                  backgroundSize: "16px 16px",
                }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={rawUrl}
                  alt={entry.name}
                  style={{
                    transform: `scale(${zoom})`,
                    transformOrigin: "center center",
                    transition: "transform 0.15s ease",
                  }}
                  className="max-h-[70vh] max-w-full rounded-md object-contain shadow-2xl"
                />
              </div>
            ) : viewerType === "pdf" ? (
              <iframe
                src={rawUrl}
                title={entry.name}
                className="h-full w-full border-0 bg-white"
              />
            ) : viewerType === "video" ? (
              <div className="flex h-full items-center justify-center p-6 bg-black">
                <video
                  src={rawUrl}
                  controls
                  autoPlay={false}
                  className="max-h-full max-w-full rounded-lg shadow-2xl"
                >
                  Your browser does not support HTML5 video preview.
                </video>
              </div>
            ) : viewerType === "audio" ? (
              <div className="flex h-full flex-col items-center justify-center gap-6 p-8 bg-[#111827]">
                <div className="rounded-full bg-brand/10 p-6 text-brand">
                  <FileGlyph name={entry.name} size={48} />
                </div>
                <div className="text-center">
                  <p className="font-mono text-base font-medium text-foreground">{entry.name}</p>
                  <p className="mt-1 text-xs text-muted-foreground font-mono">{formatBytes(entry.sizeBytes)}</p>
                </div>
                <audio src={rawUrl} controls className="w-full max-w-md">
                  Your browser does not support HTML5 audio playback.
                </audio>
              </div>
            ) : viewerType === "text" ? (
              textLoading ? (
                <div className="flex h-full items-center justify-center gap-3 p-12 text-muted-foreground">
                  <Spinner size={18} className="text-brand" />
                  <span className="font-mono text-xs">Loading file preview…</span>
                </div>
              ) : textFailed ? (
                <div className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center bg-[#0d1117]">
                  <p className="font-mono text-xs text-muted-foreground max-w-md">
                    This file could not be displayed as text. It may contain binary content, non-UTF-8 characters, or exceed the 2 MB text preview limit.
                  </p>
                  <div className="flex gap-2.5 pt-2">
                    <a
                      href={downloadUrl}
                      download={entry.name}
                      className="inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2 text-xs font-medium text-brand-foreground hover:bg-brand/90 transition"
                    >
                      <Download size={14} />
                      Download File
                    </a>
                    <a
                      href={rawUrl}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="inline-flex items-center gap-2 rounded-lg border border-border bg-muted/30 px-4 py-2 text-xs font-medium text-foreground hover:bg-muted transition"
                    >
                      <ExternalLink size={14} />
                      Open Raw
                    </a>
                  </div>
                </div>
              ) : (
                <div className="min-h-full font-mono text-xs">
                  {lines.length === 0 || (lines.length === 1 && lines[0] === "" && entry.sizeBytes === 0) ? (
                    <div className="flex min-h-[200px] items-center justify-center p-8 text-center text-slate-500 italic">
                      (Empty file)
                    </div>
                  ) : (
                    lines.map((line, i) => (
                      <div
                        key={i}
                        className="flex min-w-full leading-6 hover:bg-slate-800/40"
                      >
                        <span className="min-w-[3.5rem] select-none border-r border-slate-800 bg-[#090d13] px-3 py-0 text-right font-mono text-slate-600 shrink-0">
                          {i + 1}
                        </span>
                        <span
                          className={`flex-1 px-4 font-mono text-slate-200 ${
                            wrapText ? "whitespace-pre-wrap break-all" : "whitespace-pre"
                          }`}
                        >
                          {line || " "}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              )
            ) : (
              /* Binary / Unknown fallback card */
              <div className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center bg-[#0d1117]">
                <div className="rounded-2xl border border-border bg-card p-6 shadow-sm">
                  <FileGlyph name={entry.name} size={48} />
                </div>
                <div>
                  <h3 className="font-mono text-base font-medium text-foreground">
                    {entry.name}
                  </h3>
                  <p className="mt-1 font-mono text-xs text-muted-foreground">
                    Binary or unsupported preview format ({formatBytes(entry.sizeBytes)})
                  </p>
                </div>
                <div className="flex gap-2.5 pt-2">
                  <a
                    href={downloadUrl}
                    download={entry.name}
                    className="inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2 text-xs font-medium text-brand-foreground hover:bg-brand/90 transition"
                  >
                    <Download size={14} />
                    Download File
                  </a>
                  <a
                    href={rawUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-2 rounded-lg border border-border bg-muted/30 px-4 py-2 text-xs font-medium text-foreground hover:bg-muted transition"
                  >
                    <ExternalLink size={14} />
                    Open Raw
                  </a>
                </div>
              </div>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

