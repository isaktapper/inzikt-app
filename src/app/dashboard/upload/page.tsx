"use client";

import { useState, useCallback, useEffect } from "react";
import { Upload, FileText, Check, AlertCircle, Clock, X } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { tryGetSupabaseClient, hasSupabaseEnv } from "@/lib/supabase";
import Link from "next/link";
import { fetchJson } from "@/lib/fetchJson";

type UploadStatus = "idle" | "uploading" | "success" | "error";

type RecentUpload = {
  id: string;
  title: string;
  status: "processing" | "ready" | "error";
  created_at: string;
  size_bytes: number;
};

type Toast = {
  id: string;
  type: "success" | "error";
  message: string;
};

export default function DashboardUploadPage() {
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [status, setStatus] = useState<UploadStatus>("idle");
  const [progress, setProgress] = useState(0);
  const [dragActive, setDragActive] = useState(false);
  const [recentUploads, setRecentUploads] = useState<RecentUpload[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);

  const addToast = useCallback((type: "success" | "error", message: string) => {
    const id = Date.now().toString();
    setToasts(prev => [...prev, { id, type, message }]);
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 5000);
  }, []);

  const removeToast = (id: string) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  };

  // Fetch recent uploads
  useEffect(() => {
    async function fetchRecentUploads() {
      try {
        const data = await fetchJson<RecentUpload[]>("/api/documents");
        setRecentUploads(data.slice(0, 5)); // Show only 5 most recent
      } catch (e) {
        console.error("Failed to fetch recent uploads:", e);
      }
    }
    fetchRecentUploads();
  }, [status]);

  const validateFile = (file: File): string | null => {
    const name = file.name.toLowerCase();
    if (!(name.endsWith('.pdf') || name.endsWith('.docx') || name.endsWith('.txt') || 
         name.endsWith('.csv'))) {
      addToast("error", "Filtyp stöds inte. Tillåtna: PDF, DOCX, TXT, CSV.");
      return "Ogiltigt filformat";
    }
    if (file.size > 15 * 1024 * 1024) {
      addToast("error", "Max filstorlek är 15 MB.");
      return "För stor fil";
    }
    return null;
  };

  const handleDrag = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === "dragenter" || e.type === "dragover") {
      setDragActive(true);
    } else if (e.type === "dragleave") {
      setDragActive(false);
    }
  }, []);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);

    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      const droppedFile = e.dataTransfer.files[0];
      const validationError = validateFile(droppedFile);
      if (validationError) {
        addToast("error", validationError);
        return;
      }
      setFile(droppedFile);
      setTitle(droppedFile.name.replace(/\.[^/.]+$/, "")); // Remove extension
    }
      }, [addToast]);

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const validationError = validateFile(e.target.files[0]);
      if (validationError) {
        addToast("error", validationError);
        return;
      }
      setFile(e.target.files[0]);
      setTitle(e.target.files[0].name.replace(/\.[^/.]+$/, "")); // Remove extension
    }
  };

  const handleUpload = async () => {
    if (!file) return;

    const supabase = tryGetSupabaseClient();
    if (!hasSupabaseEnv() || !supabase) {
      addToast("error", "Supabase ej konfigurerat.");
      return;
    }

    const { data } = await supabase.auth.getUser();
    if (!data.user?.id) {
      addToast("error", "Inte inloggad.");
      return;
    }

    setStatus("uploading");
    setProgress(0);

    const form = new FormData();
    form.append("file", file);
    if (title.trim()) form.append("title", title.trim());

    // All files now go to the same endpoint
    const fileName = file.name.toLowerCase();
    const isCSV = fileName.endsWith('.csv');
    const endpoint = "/api/upload";

    try {
      // Simulate progress updates
      const progressInterval = setInterval(() => {
        setProgress(prev => Math.min(prev + Math.random() * 30, 90));
      }, 500);

      const json = await fetchJson<{ ok: boolean; id: string; title: string; chunksCreated?: number }>(endpoint, {
        method: "POST",
        body: form
      });

      clearInterval(progressInterval);
      setProgress(100);
      setStatus("success");
      
      const successMessage = isCSV && json.chunksCreated 
        ? `${json.title} har laddats upp! (${json.chunksCreated} rader bearbetade)`
        : `${json.title} har laddats upp!`;
      addToast("success", successMessage);
      
      // Reset form after success
      setTimeout(() => {
        setFile(null);
        setTitle("");
        setStatus("idle");
        setProgress(0);
      }, 2000);

    } catch (e) {
      setStatus("error");
      addToast("error", e instanceof Error ? e.message : "Uppladdningen misslyckades.");
    }
  };

  const resetFile = () => {
    setFile(null);
    setTitle("");
    setStatus("idle");
    setProgress(0);
  };

  const getStatusIcon = (uploadStatus: string) => {
    switch (uploadStatus) {
      case "ready": return <Check className="w-4 h-4 text-green-600" />;
      case "error": return <AlertCircle className="w-4 h-4 text-red-600" />;
      default: return <Clock className="w-4 h-4 text-yellow-600" />;
    }
  };

  const getStatusColor = (uploadStatus: string) => {
    switch (uploadStatus) {
      case "ready": return "border-green-200 bg-green-50 text-green-700";
      case "error": return "border-red-200 bg-red-50 text-red-700";
      default: return "border-yellow-200 bg-yellow-50 text-yellow-700";
    }
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div>
        <motion.h1 
          className="font-serif text-2xl sm:text-3xl leading-tight tracking-tight font-semibold mb-3 text-slate-900"
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
        >
          Ladda upp dokument
        </motion.h1>
        <motion.p 
          className="muted text-base"
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.1 }}
        >
                              PDF, DOCX, TXT, CSV. Vi chunkar och indexerar för dig.
        </motion.p>
      </div>

      {/* Upload Area */}
      <motion.div
        className="card p-8"
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, delay: 0.2 }}
      >
        {!file ? (
          <div
            className={`
              relative border-2 border-dashed rounded-2xl p-12 text-center transition-all duration-200
              ${dragActive 
                ? "border-blue-400 bg-blue-50" 
                : "border-slate-300 hover:border-blue-400 hover:bg-blue-25"
              }
            `}
            onDragEnter={handleDrag}
            onDragLeave={handleDrag}
            onDragOver={handleDrag}
            onDrop={handleDrop}
          >
            <input
              type="file"
                                    accept=".pdf,.docx,.txt,.csv"
              onChange={handleFileSelect}
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
            />
            
            <div className="space-y-4">
              <div className="w-16 h-16 bg-blue-100 rounded-2xl flex items-center justify-center mx-auto">
                <Upload className="w-8 h-8 text-blue-600" />
              </div>
              
              <div>
                <h3 className="text-base font-semibold text-slate-900 mb-2">
                  Dra och släpp din fil här
                </h3>
                <p className="text-slate-500 text-sm mb-4">
                  eller klicka för att välja en fil
                </p>
                <p className="text-sm text-slate-400">
                  Stöder PDF, DOCX, TXT, CSV • Max 15 MB
                </p>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            {/* File Preview */}
            <div className="flex items-start gap-4 p-4 bg-slate-50 rounded-2xl">
              <div className="w-12 h-12 bg-blue-100 rounded-xl flex items-center justify-center flex-shrink-0">
                <FileText className="w-6 h-6 text-blue-600" />
              </div>
              
              <div className="flex-1 min-w-0">
                <h4 className="font-medium text-slate-900 truncate">{file.name}</h4>
                <p className="text-sm text-slate-500">
                  {(file.size / 1024 / 1024).toFixed(2)} MB
                </p>
              </div>
              
              {status === "idle" && (
                <button
                  onClick={resetFile}
                  className="p-2 hover:bg-slate-200 rounded-xl transition-colors"
                >
                  <X className="w-4 h-4 text-slate-400" />
                </button>
              )}
            </div>

            {/* Title Input */}
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">
                Titel (valfritt)
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ange en beskrivande titel"
                className="input"
                disabled={status === "uploading"}
              />
            </div>

            {/* Progress */}
            {status === "uploading" && (
              <div className="space-y-3">
                <div className="flex justify-between items-center">
                  <span className="text-sm font-medium text-slate-700">Laddar upp...</span>
                  <span className="text-sm text-slate-500">{Math.round(progress)}%</span>
                </div>
                <div className="w-full bg-slate-200 rounded-full h-2 overflow-hidden">
                  <motion.div
                    className="h-2 bg-blue-600 rounded-full"
                    initial={{ width: "0%" }}
                    animate={{ width: `${progress}%` }}
                    transition={{ duration: 0.3 }}
                  />
                </div>
              </div>
            )}

            {/* Actions */}
            <div className="flex gap-3">
              {status === "idle" && (
                <>
                  <button onClick={handleUpload} className="btn flex-1">
                    <Upload className="w-4 h-4" />
                    Ladda upp
                  </button>
                  <button onClick={resetFile} className="btn-secondary">
                    Avbryt
                  </button>
                </>
              )}
              
              {status === "success" && (
                <div className="flex-1 p-3 bg-green-50 border border-green-200 rounded-2xl flex items-center gap-3">
                  <Check className="w-5 h-5 text-green-600" />
                  <span className="text-green-700 font-medium">Uppladdning klar!</span>
                </div>
              )}
              
              {status === "error" && (
                <button onClick={handleUpload} className="btn flex-1">
                  <Upload className="w-4 h-4" />
                  Försök igen
                </button>
              )}
            </div>
          </div>
        )}
      </motion.div>

      {/* Recent Uploads */}
      {recentUploads.length > 0 && (
        <motion.div
          className="space-y-4"
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.3 }}
        >
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold text-slate-900">Senaste uppladdningar</h3>
            <Link href="/dashboard/library" className="text-sm text-blue-600 hover:text-blue-700 font-medium">
              Visa alla
            </Link>
          </div>
          
          <div className="space-y-3">
            {recentUploads.map((upload, index) => (
              <motion.div
                key={upload.id}
                className="card p-4 hover:shadow-md transition-shadow duration-200"
                initial={{ opacity: 0, x: -20 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.3, delay: index * 0.1 }}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 bg-slate-100 rounded-xl flex items-center justify-center">
                      <FileText className="w-5 h-5 text-slate-600" />
                    </div>
                    <div>
                      <h4 className="font-medium text-slate-900">{upload.title}</h4>
                      <p className="text-sm text-slate-500">
                        {(upload.size_bytes / 1024 / 1024).toFixed(2)} MB • {
                          new Date(upload.created_at).toLocaleDateString("sv-SE")
                        }
                      </p>
                    </div>
                  </div>
                  
                  <div className={`flex items-center gap-2 px-3 py-1.5 rounded-full text-sm font-medium ${getStatusColor(upload.status)}`}>
                    {getStatusIcon(upload.status)}
                    <span className="capitalize">{upload.status}</span>
                  </div>
                </div>
              </motion.div>
            ))}
          </div>
        </motion.div>
      )}

      {/* Toast Notifications */}
      <div className="fixed top-4 right-4 z-50 space-y-2">
        <AnimatePresence>
          {toasts.map((toast) => (
            <motion.div
              key={toast.id}
              className={`
                p-4 rounded-2xl shadow-lg border max-w-sm
                ${toast.type === "success" 
                  ? "bg-green-50 border-green-200 text-green-800" 
                  : "bg-red-50 border-red-200 text-red-800"
                }
              `}
              initial={{ opacity: 0, x: 100, scale: 0.8 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: 100, scale: 0.8 }}
              transition={{ duration: 0.3 }}
            >
              <div className="flex items-start gap-3">
                <div className="flex-shrink-0">
                  {toast.type === "success" ? (
                    <Check className="w-5 h-5" />
                  ) : (
                    <AlertCircle className="w-5 h-5" />
                  )}
                </div>
                <div className="flex-1">
                  <p className="text-sm font-medium">{toast.message}</p>
                </div>
                <button
                  onClick={() => removeToast(toast.id)}
                  className="flex-shrink-0 p-1 hover:bg-black/10 rounded-lg transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
} 