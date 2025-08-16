"use client";

import { useEffect, useMemo, useState } from "react";
import { Search, BookOpen, Filter, FileText, Clock, Check, AlertCircle, MessageCircle, Upload as UploadIcon, Trash2 } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import Link from "next/link";
import { tryGetSupabaseClient, hasSupabaseEnv } from "@/lib/supabase";
import { fetchJson } from "@/lib/fetchJson";

type DocumentRow = {
  id: string;
  title: string;
  status: "processing" | "ready" | "error" | string;
  created_at: string;
  size_bytes: number | null;
  chunk_count?: number;
};

type FilterStatus = "all" | "ready" | "processing" | "error";

export default function DashboardLibraryPage() {
  const [docs, setDocs] = useState<DocumentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [filterStatus, setFilterStatus] = useState<FilterStatus>("all");
  const [deletingIds, setDeletingIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    let isMounted = true;
    async function fetchDocs() {
      setError(null);
      setLoading(true);
      const supabase = tryGetSupabaseClient();
      if (!hasSupabaseEnv() || !supabase) {
        setError("Supabase ej konfigurerat.");
        setLoading(false);
        return;
      }
      const { data } = await supabase.auth.getUser();
      const userId = data.user?.id;
      if (!userId) {
        setError("Inte inloggad.");
        setLoading(false);
        return;
      }
      try {
        const list = await fetchJson<DocumentRow[]>("/api/documents");
        if (isMounted) setDocs(list);
      } catch (e) {
        if (isMounted) setError(e instanceof Error ? e.message : "Fel vid hämtning");
      } finally {
        if (isMounted) setLoading(false);
      }
    }
    fetchDocs();
    return () => {
      isMounted = false;
    };
  }, []);

  const filteredDocs = useMemo(() => {
    return docs.filter(doc => {
      const matchesSearch = doc.title.toLowerCase().includes(searchQuery.toLowerCase());
      const matchesFilter = filterStatus === "all" || doc.status === filterStatus;
      return matchesSearch && matchesFilter;
    });
  }, [docs, searchQuery, filterStatus]);

  const getStatusConfig = (status: string) => {
    switch (status) {
      case "ready":
        return {
          icon: <Check className="w-4 h-4" />,
          text: "Redo",
          className: "bg-green-50 text-green-700 border-green-200"
        };
      case "error":
        return {
          icon: <AlertCircle className="w-4 h-4" />,
          text: "Fel",
          className: "bg-red-50 text-red-700 border-red-200"
        };
      default:
        return {
          icon: <Clock className="w-4 h-4" />,
          text: "Bearbetar",
          className: "bg-yellow-50 text-yellow-700 border-yellow-200"
        };
    }
  };

  const formatter = useMemo(() => new Intl.DateTimeFormat("sv-SE", { 
    dateStyle: "medium", 
    timeStyle: "short" 
  }), []);

  const statusCounts = useMemo(() => {
    const counts = { all: docs.length, ready: 0, processing: 0, error: 0 };
    docs.forEach(doc => {
      if (doc.status === "ready") counts.ready++;
      else if (doc.status === "error") counts.error++;
      else counts.processing++;
    });
    return counts;
  }, [docs]);

  const handleDeleteDocument = async (documentId: string) => {
    if (!confirm("Är du Säker på att du vill ta bort detta dokument? Detta kan inte ångras.")) {
      return;
    }

    setDeletingIds(prev => new Set(prev).add(documentId));

    try {
      const response = await fetchJson<{ success: boolean }>(`/api/documents?id=${documentId}`, {
        method: "DELETE"
      });

      if (response.success) {
        // Remove the document from the local state
        setDocs(prev => prev.filter(doc => doc.id !== documentId));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Fel vid borttagning av dokument");
    } finally {
      setDeletingIds(prev => {
        const newSet = new Set(prev);
        newSet.delete(documentId);
        return newSet;
      });
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="flex items-center gap-3">
          <div className="animate-spin w-6 h-6 border-2 border-blue-600 border-t-transparent rounded-full"></div>
          <span className="text-slate-600">Laddar bibliotek...</span>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="text-center py-12">
        <AlertCircle className="w-12 h-12 text-red-500 mx-auto mb-4" />
        <h3 className="text-base font-semibold text-slate-900 mb-2">Något gick fel</h3>
        <p className="text-slate-600">{error}</p>
      </div>
    );
  }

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
          Bibliotek
        </motion.h1>
        <motion.p 
          className="muted text-base"
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.1 }}
        >
          Alla dina dokument och deras status. Klicka för att fråga dokumenten.
        </motion.p>
      </div>

      {docs.length === 0 ? (
        // Empty State
        <motion.div 
          className="text-center py-16"
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.5, delay: 0.2 }}
        >
          <div className="w-20 h-20 bg-blue-100 rounded-2xl flex items-center justify-center mx-auto mb-6">
            <BookOpen className="w-10 h-10 text-blue-600" />
          </div>
          <h3 className="text-lg font-semibold text-slate-900 mb-3">
            Inga dokument än
          </h3>
          <p className="text-slate-500 text-sm mb-8 max-w-md mx-auto">
            Ladda upp din första fil för att komma igång med att ställa frågor till dina dokument.
          </p>
          <div className="flex flex-col sm:flex-row gap-3 justify-center">
            <Link href="/dashboard/upload" className="btn">
              <UploadIcon className="w-4 h-4" />
              Ladda upp dokument
            </Link>
            <Link href="/dashboard/ask" className="btn-secondary">
              <MessageCircle className="w-4 h-4" />
              Fråga dokumenten
            </Link>
          </div>
        </motion.div>
      ) : (
        <>
          {/* Search and Filter */}
          <motion.div
            className="card p-6 space-y-4"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.2 }}
          >
            <div className="flex flex-col sm:flex-row gap-4">
              {/* Search */}
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-slate-400" />
                <input
                  type="text"
                  placeholder="Sök efter dokumenttitel..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="input pl-10"
                />
              </div>

              {/* Filter */}
              <div className="relative">
                <select
                  value={filterStatus}
                  onChange={(e) => setFilterStatus(e.target.value as FilterStatus)}
                  className="input pr-10 appearance-none cursor-pointer"
                >
                  <option value="all">Alla ({statusCounts.all})</option>
                  <option value="ready">Redo ({statusCounts.ready})</option>
                  <option value="processing">Bearbetar ({statusCounts.processing})</option>
                  <option value="error">Fel ({statusCounts.error})</option>
                </select>
                <Filter className="absolute right-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
              </div>
            </div>
          </motion.div>

          {/* Documents Table */}
          <motion.div
            className="card overflow-hidden"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.3 }}
          >
            {filteredDocs.length === 0 ? (
              <div className="p-8 text-center">
                <Search className="w-12 h-12 text-slate-400 mx-auto mb-4" />
                <h3 className="text-base font-semibold text-slate-900 mb-2">
                  Inga dokument hittades
                </h3>
                <p className="text-slate-500 text-sm">
                  Prova att ändra din sökning eller filter.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="text-left px-6 py-4 text-sm font-semibold text-slate-700">
                        Dokument
                      </th>
                      <th className="text-left px-6 py-4 text-sm font-semibold text-slate-700">
                        Status
                      </th>
                      <th className="text-left px-6 py-4 text-sm font-semibold text-slate-700">
                        Storlek
                      </th>
                      <th className="text-left px-6 py-4 text-sm font-semibold text-slate-700">
                        Skapad
                      </th>
                      <th className="text-right px-6 py-4 text-sm font-semibold text-slate-700">
                        Åtgärder
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    <AnimatePresence mode="popLayout">
                      {filteredDocs.map((doc, index) => {
                        const statusConfig = getStatusConfig(doc.status);
                        return (
                          <motion.tr
                            key={doc.id}
                            className="hover:bg-slate-50 transition-colors"
                            initial={{ opacity: 0, y: 20 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -20 }}
                            transition={{ duration: 0.3, delay: index * 0.05 }}
                          >
                            <td className="px-6 py-4">
                              <div className="flex items-center gap-3">
                                <div className="w-10 h-10 bg-blue-100 rounded-xl flex items-center justify-center flex-shrink-0">
                                  <FileText className="w-5 h-5 text-blue-600" />
                                </div>
                                <div className="min-w-0">
                                  <h4 className="font-medium text-slate-900 truncate">
                                    {doc.title}
                                  </h4>
                                  {typeof doc.chunk_count === 'number' && (
                                    <p className="text-sm text-slate-500">
                                      {doc.chunk_count} chunks
                                    </p>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className="px-6 py-4">
                              <div className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-sm font-medium border ${statusConfig.className}`}>
                                {statusConfig.icon}
                                {statusConfig.text}
                              </div>
                            </td>
                            <td className="px-6 py-4 text-slate-600">
                              {typeof doc.size_bytes === 'number' 
                                ? `${(doc.size_bytes / 1024 / 1024).toFixed(2)} MB`
                                : "—"
                              }
                            </td>
                            <td className="px-6 py-4 text-slate-600">
                              {formatter.format(new Date(doc.created_at))}
                            </td>
                            <td className="px-6 py-4 text-right">
                              <button
                                onClick={() => handleDeleteDocument(doc.id)}
                                disabled={deletingIds.has(doc.id)}
                                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-red-600 hover:text-red-700 hover:bg-red-50 rounded-xl transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                              >
                                {deletingIds.has(doc.id) ? (
                                  <div className="w-4 h-4 animate-spin border-2 border-red-600 border-t-transparent rounded-full" />
                                ) : (
                                  <Trash2 className="w-4 h-4" />
                                )}
                                {deletingIds.has(doc.id) ? "Tar bort..." : "Ta bort"}
                              </button>
                            </td>
                          </motion.tr>
                        );
                      })}
                    </AnimatePresence>
                  </tbody>
                </table>
              </div>
            )}
          </motion.div>

          {/* Quick Actions */}
          <motion.div
            className="flex flex-col sm:flex-row gap-4"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.4 }}
          >
            <Link href="/dashboard/ask" className="btn flex-1 justify-center">
              <MessageCircle className="w-4 h-4" />
              Fråga alla dokument
            </Link>
            <Link href="/dashboard/upload" className="btn-secondary flex-1 justify-center">
              <UploadIcon className="w-4 h-4" />
              Ladda upp nytt dokument
            </Link>
          </motion.div>
        </>
      )}
    </div>
  );
} 