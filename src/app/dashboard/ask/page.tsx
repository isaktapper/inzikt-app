"use client";

import { useState, useRef, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { tryGetSupabaseClient, hasSupabaseEnv } from "@/lib/supabase";
import { fetchJson } from "@/lib/fetchJson";
import { AIInputField } from "@/components/ui/ai-input";
import { useChatHistory } from "@/hooks/useChatHistory";
import { SourceChip, type SourceRef } from '@/components/source/source-chip';
import { SourceViewer } from '@/components/source/source-viewer';
import LoadingMessage from '@/components/LoadingMessage';

type Source = { 
  idx: number;
  title: string; 
  preview: string; 
  documentId: string; 
  location?: string;
};

type Message = {
  id: string;
  type: "user" | "assistant";
  content: string;
  sources?: Source[];
  timestamp: Date;
  answerId?: string; // För feedback på svar
  isReused?: boolean; // Om svaret återanvänts från tidigare
  originalQuestion?: string; // Ursprungsfrågan för feedback
  confidence?: "Säker" | "Osäker"; // visning i UI istället för procentskala
};

export default function DashboardAskPage() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedbackLoading, setFeedbackLoading] = useState<Set<string>>(new Set());
  const [givenFeedback, setGivenFeedback] = useState<Set<string>>(new Set());
  const [activeTab, setActiveTab] = useState<'chat' | 'history'>('chat');
  const [expandedHistoryIds, setExpandedHistoryIds] = useState<Set<string>>(new Set());
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Source viewer state
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerSources, setViewerSources] = useState<SourceRef[]>([]);
  const [viewerInitialIndex, setViewerInitialIndex] = useState(0);
  const [viewerQuery, setViewerQuery] = useState<string | undefined>(undefined);
  
  // Chat history hook
  const { data: chatHistory, loading: historyLoading, error: historyError, refetch: refetchHistory } = useChatHistory();

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  const toggleHistoryExpansion = (historyId: string) => {
    setExpandedHistoryIds(prev => {
      const newSet = new Set(prev);
      if (newSet.has(historyId)) {
        newSet.delete(historyId);
      } else {
        newSet.add(historyId);
      }
      return newSet;
    });
  };

  const truncateText = (text: string, maxLength: number = 100) => {
    if (text.length <= maxLength) return text;
    return text.substring(0, maxLength) + '...';
  };

  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    const now = new Date();
    const diffTime = Math.abs(now.getTime() - date.getTime());
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
    
    if (diffDays === 1) {
      return 'Idag';
    } else if (diffDays === 2) {
      return 'Igår';
    } else if (diffDays <= 7) {
      return `${diffDays - 1} dagar sedan`;
    } else {
      return date.toLocaleDateString('sv-SE');
    }
  };

  async function handleFeedback(answerId: string, helpful: boolean, question: string) {
    if (!answerId) return;
    
    setFeedbackLoading(prev => new Set(prev).add(answerId));
    
    try {
      await fetchJson("/api/feedback", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ 
          answer_id: answerId, 
          helpful,
          question 
        })
      });
      
      setGivenFeedback(prev => new Set(prev).add(answerId));
    } catch (e) {
      console.error('Feedback error:', e);
      setError(e instanceof Error ? e.message : "Kunde inte spara feedback");
    } finally {
      setFeedbackLoading(prev => {
        const newSet = new Set(prev);
        newSet.delete(answerId);
        return newSet;
      });
    }
  }

  async function handleAsk(questionText: string) {
    if (!questionText.trim()) return;

    setError(null);
    const messageId = Date.now().toString();
    
    // Add user message
    const userMessage: Message = {
      id: `user-${messageId}`,
      type: "user",
      content: questionText,
      timestamp: new Date(),
    };
    
    setMessages(prev => [...prev, userMessage]);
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
      // Try streaming first
      const response = await fetch("/api/ask", {
        method: "POST",
        headers: { 
          "content-type": "application/json",
          "accept": "text/stream"
        },
        body: JSON.stringify({ question: questionText, topK: 6 })
      });

      if (response.headers.get('content-type')?.includes('text/stream')) {
        // Handle streaming response
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}: ${response.statusText}`);
        }
        
        const reader = response.body?.getReader();
        const decoder = new TextDecoder();
        
        let assistantMessage: Message | null = null;
        let streamingContent = "";
        let hasStartedStreaming = false;

        if (reader) {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;

            const chunk = decoder.decode(value);
            const lines = chunk.split('\n');
            
            for (const line of lines) {
              if (line.startsWith('data: ')) {
                try {
                  const data = JSON.parse(line.slice(6));
                  
                                     if (data.complete) {
                     // Final metadata received
                     if (assistantMessage) {
                       setMessages(prev => prev.map(msg => 
                         msg.id === assistantMessage!.id 
                           ? { 
                               ...msg, 
                               sources: data.sources || [],
                               answerId: data.answerId,
                               isReused: data.isReused,
                               confidence: data.confidence || (data.sources && data.sources.length > 0 ? "Säker" : "Osäker")
                             }
                           : msg
                       ));
                     }
                     setLoading(false);
                     setError(null); // Clear any previous errors
                     
                     // Uppdatera chat history efter ett nytt svar
                     setTimeout(() => {
                       refetchHistory();
                     }, 1000);
                   } else if (data.error) {
                     // Handle streaming error
                     setError(data.error);
                     setLoading(false);
                   } else if (data.chunk) {
                    // Streaming content chunk
                    streamingContent += data.chunk;
                    
                    if (!hasStartedStreaming) {
                      // First chunk received - immediately replace loading state
                      hasStartedStreaming = true;
                      setLoading(false);
                      
                      assistantMessage = {
                        id: `assistant-${messageId}`,
                        type: "assistant",
                        content: streamingContent,
                        sources: [],
                        timestamp: new Date(),
                        originalQuestion: questionText,
                        confidence: "Osäker",
                      };
                      
                      setMessages(prev => [...prev, assistantMessage!]);
                    } else {
                      // Update existing message with new content
                      setMessages(prev => prev.map(msg => 
                        msg.id === `assistant-${messageId}` 
                          ? { ...msg, content: streamingContent }
                          : msg
                      ));
                    }
                  }
                } catch (e) {
                  console.error('Error parsing streaming data:', e);
                }
              }
            }
          }
        }
      } else {
        // Fallback to non-streaming response
        const json = await response.json() as { answer: string; sources: Source[]; answerId?: string; isReused?: boolean; confidence?: "Säker" | "Osäker" };

        console.log("FRONTEND RECEIVED RESPONSE:", json);
        console.log("Answer text:", json.answer);
        console.log("Sources:", json.sources);

        // Add assistant message
        const assistantMessage: Message = {
          id: `assistant-${messageId}`,
          type: "assistant",
          content: json.answer,
          sources: json.sources || [],
          timestamp: new Date(),
          answerId: json.answerId,
          isReused: json.isReused,
          originalQuestion: questionText,
          confidence: json.confidence || (json.sources && json.sources.length > 0 ? "Säker" : "Osäker"),
        };
        
        setMessages(prev => [...prev, assistantMessage]);
        setLoading(false);

        // Uppdatera chat history efter ett nytt svar
        setTimeout(() => {
          refetchHistory();
        }, 1000);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Någonting gick fel");
      setLoading(false);
    }
  }

  const isEmpty = messages.length === 0;

  return (
    <div className="h-[calc(100vh-5rem)] flex flex-col">
      {/* Tabs */}
      <div className="px-2">
        <div className="flex space-x-1">
          <button
            onClick={() => setActiveTab('chat')}
            className={`px-4 py-2 text-sm font-medium rounded-t-lg border-b-2 transition-colors ${
              activeTab === 'chat'
                ? 'text-blue-600 border-blue-500 bg-blue-50'
                : 'text-slate-500 border-transparent hover:text-slate-700 hover:bg-slate-50'
            }`}
          >
            Chat
          </button>
          <button
            onClick={() => setActiveTab('history')}
            className={`px-4 py-2 text-sm font-medium rounded-t-lg border-b-2 transition-colors ${
              activeTab === 'history'
                ? 'text-blue-600 border-blue-500 bg-blue-50'
                : 'text-slate-500 border-transparent hover:text-slate-700 hover:bg-slate-50'
            }`}
          >
            Tidigare frågor
            {chatHistory.length > 0 && (
              <span className="ml-1 text-xs bg-slate-200 text-slate-600 px-1.5 py-0.5 rounded-full">
                {chatHistory.length}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Content Area */}
      <div className="flex-1 overflow-y-auto space-y-6 px-2 pb-4">
        {activeTab === 'chat' ? (
          // Chat Content
          <>
          <AnimatePresence mode="popLayout">
            {isEmpty ? (
              // Empty State
              <motion.div
                className="flex flex-col items-center justify-center h-full space-y-8"
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                transition={{ duration: 0.3 }}
              >
                <div className="text-center space-y-4">
                  <div className="w-20 h-20 bg-gradient-to-br from-blue-100 to-purple-100 rounded-3xl flex items-center justify-center mx-auto mb-6">
                    <div className="w-10 h-10 bg-gradient-to-br from-blue-500 to-purple-600 rounded-2xl flex items-center justify-center">
                      <span className="text-white font-bold text-lg">?</span>
                    </div>
                  </div>
                  <h3 className="text-2xl font-semibold text-slate-900 mb-3">
                    Börja konversationen
                  </h3>
                  <p className="text-slate-500 text-lg max-w-md mx-auto">
                    Ställ en fråga till dina dokument och få intelligenta svar baserade på ditt innehåll.
                  </p>
                </div>
              </motion.div>
            ) : (
              // Messages
              messages.map((message, index) => (
                <motion.div
                  key={message.id}
                  className={`flex ${message.type === "user" ? "justify-end" : "justify-start"}`}
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.3, delay: index * 0.1 }}
                >
                  <div className={`max-w-5xl ${message.type === "user" ? "ml-8" : "mr-8"}`}>
                    <div
                      className={`p-3 rounded-xl ${
                        message.type === "user"
                          ? "bg-blue-800/80 text-white"
                          : "bg-white border border-slate-200 text-slate-900"
                      }`}
                    >
                      <div className="whitespace-pre-wrap leading-relaxed text-sm">
                        {message.content}
                      </div>
                      {message.type === "assistant" && message.confidence && (
                        <div className="mt-2">
                          <span className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-medium border ${message.confidence === 'Säker' ? 'bg-green-50 text-green-700 border-green-200' : 'bg-yellow-50 text-yellow-700 border-yellow-200'}`}>
                            {message.confidence === 'Säker' ? 'Säker' : 'Osäker'}
                          </span>
                        </div>
                      )}
                      
                      {/* Sources */}
                      {message.sources && message.sources.length > 0 && (
                        <div className="mt-3 pt-3 border-t border-slate-200">
                          <p className="text-xs font-medium text-slate-600 mb-2">Källor</p>
                          <div className="flex flex-wrap gap-1.5">
                            {message.sources.map((source, idx) => (
                              <SourceChip
                                key={idx}
                                source={source as unknown as SourceRef}
                                index={idx}
                                onClick={(clickedIdx) => {
                                  setViewerSources(message.sources as unknown as SourceRef[]);
                                  setViewerInitialIndex(clickedIdx);
                                  setViewerQuery(message.originalQuestion || undefined);
                                  setViewerOpen(true);
                                }}
                              />
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Feedback Buttons for Assistant Messages */}
                      {message.type === "assistant" && message.answerId && message.originalQuestion && (
                        <div className="mt-3 pt-3 border-t border-slate-200">
                          <div className="flex items-center justify-between">
                            <p className="text-xs font-medium text-slate-600">
                              Var detta svar hjälpsamt?
                              {message.isReused && (
                                <span className="ml-1 text-slate-500">(återanvänt)</span>
                              )}
                            </p>
                            
                            {!givenFeedback.has(message.answerId) ? (
                              <div className="flex gap-2">
                                <button
                                  onClick={() => handleFeedback(message.answerId!, true, message.originalQuestion!)}
                                  disabled={feedbackLoading.has(message.answerId)}
                                  className="px-3 py-1.5 text-xs font-medium text-green-700 bg-green-50 hover:bg-green-100 rounded-md border border-green-200 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                                >
                                  {feedbackLoading.has(message.answerId) ? "..." : "Hjälpsam"}
                                </button>
                                <button
                                  onClick={() => handleFeedback(message.answerId!, false, message.originalQuestion!)}
                                  disabled={feedbackLoading.has(message.answerId)}
                                  className="px-3 py-1.5 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 rounded-md border border-red-200 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                                >
                                  {feedbackLoading.has(message.answerId) ? "..." : "Inte hjälpsam"}
                                </button>
                              </div>
                            ) : (
                              <span className="text-xs text-slate-500 italic">
                                Tack för din feedback!
                              </span>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </motion.div>
              ))
            )}
            
            {(loading || error) && (
              <LoadingMessage 
                hasError={!!error}
                onRetry={() => {
                  setError(null);
                  const lastUserMessage = messages[messages.length - 1];
                  if (lastUserMessage?.type === "user") {
                    handleAsk(lastUserMessage.content);
                  }
                }}
              />
            )}
          </AnimatePresence>
          
          <div ref={messagesEndRef} />
          <SourceViewer
            isOpen={viewerOpen}
            onOpenChange={setViewerOpen}
            sources={viewerSources}
            initialIndex={viewerInitialIndex}
            query={viewerQuery}
          />
          </>
        ) : (
          // History Content
          <div className="space-y-4">
            {historyLoading ? (
              <div className="flex items-center justify-center py-8">
                <div className="flex space-x-1">
                  <div className="w-2 h-2 bg-slate-400 rounded-full animate-bounce"></div>
                  <div className="w-2 h-2 bg-slate-400 rounded-full animate-bounce" style={{ animationDelay: "0.1s" }}></div>
                  <div className="w-2 h-2 bg-slate-400 rounded-full animate-bounce" style={{ animationDelay: "0.2s" }}></div>
                </div>
                <span className="ml-2 text-slate-500">Laddar historik...</span>
              </div>
            ) : historyError ? (
              <div className="text-center py-8">
                <p className="text-red-600 mb-2">{historyError}</p>
                <button
                  onClick={refetchHistory}
                  className="text-blue-600 hover:text-blue-800 text-sm"
                >
                  Försök igen
                </button>
              </div>
            ) : chatHistory.length === 0 ? (
              <div className="text-center py-12">
                <div className="w-16 h-16 bg-slate-100 rounded-full flex items-center justify-center mx-auto mb-4">
                  <span className="text-slate-400 text-xl">📝</span>
                </div>
                <h3 className="text-lg font-medium text-slate-900 mb-2">Ingen historik ännu</h3>
                <p className="text-slate-500">Dina tidigare frågor och svar kommer att visas här.</p>
              </div>
            ) : (
              <div className="space-y-3">
                {chatHistory.map((item) => (
                  <motion.div
                    key={item.id}
                    className="bg-white border border-slate-200 rounded-lg p-4 hover:border-slate-300 transition-colors"
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                  >
                    <div className="flex items-start justify-between mb-2">
                      <div className="flex-1">
                        <p className="text-sm font-medium text-slate-900">
                          {truncateText(item.question)}
                        </p>
                        <p className="text-xs text-slate-500 mt-1">
                          {formatDate(item.created_at)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 ml-4">
                        {item.source_refs && item.source_refs.length > 0 && (
                          <span className="inline-flex items-center px-2 py-1 bg-blue-50 text-blue-700 text-xs rounded-full">
                            {item.source_refs.length} källa{item.source_refs.length !== 1 ? 'r' : ''}
                          </span>
                        )}
                        <button
                          onClick={() => toggleHistoryExpansion(item.id)}
                          className="text-slate-400 hover:text-slate-600 transition-colors"
                        >
                          {expandedHistoryIds.has(item.id) ? (
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 15l7-7 7 7" />
                            </svg>
                          ) : (
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                            </svg>
                          )}
                        </button>
                      </div>
                    </div>

                    <AnimatePresence>
                      {expandedHistoryIds.has(item.id) && (
                        <motion.div
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: 'auto' }}
                          exit={{ opacity: 0, height: 0 }}
                          transition={{ duration: 0.2 }}
                          className="border-t border-slate-100 pt-3 mt-3"
                        >
                          <div className="space-y-3">
                            <div>
                              <p className="text-xs font-medium text-slate-600 mb-1">Fullständig fråga:</p>
                              <p className="text-sm text-slate-900">{item.question}</p>
                            </div>
                            <div>
                              <p className="text-xs font-medium text-slate-600 mb-1">Svar:</p>
                              <div className="text-sm text-slate-900 whitespace-pre-wrap leading-relaxed">
                                {item.answer}
                              </div>
                            </div>
                            {item.source_refs && item.source_refs.length > 0 && (
                              <div>
                                <p className="text-xs font-medium text-slate-600 mb-1">Källor:</p>
                                <div className="flex flex-wrap gap-1.5">
                                  {(item.source_refs as Array<{ title?: string; location?: string } | null>).map((source, idx) => (
                                    <div
                                      key={idx}
                                      className="inline-flex items-center gap-1.5 px-2 py-1 bg-slate-50 text-slate-600 rounded-md text-xs border border-slate-200"
                                    >
                                      <span className="text-slate-500 font-medium">
                                        {source?.title || 'Okänd källa'}
                                      </span>
                                      {source?.location && (
                                        <>
                                          <span className="text-slate-400">—</span>
                                          <span className="text-slate-500 text-xs">
                                            {source.location}
                                          </span>
                                        </>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </motion.div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* AI Input Field - Fixed at bottom - Only show in chat tab */}
      {activeTab === 'chat' && (
      <div className="px-2 pt-3 pb-2">
        {error && (
          <motion.div
            className="mb-4 p-3 bg-red-50 border border-red-200 rounded-xl text-red-700 text-sm max-w-5xl mx-auto"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
          >
            {error}
          </motion.div>
        )}
        
        <div className="w-full max-w-5xl mx-auto">
          <AIInputField
            onSubmit={handleAsk}
            placeholder="Skriv din fråga här..."
            disabled={loading}
          />
        </div>
        
        <p className="text-xs text-slate-500 mt-2 text-center max-w-5xl mx-auto">
          Inzikt kan göra fel. Kontrollera svaret innan du använder det i praktiken.
        </p>
      </div>
      )}
    </div>
  );
} 