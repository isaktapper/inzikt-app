import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';

interface LoadingMessageProps {
  onRetry?: () => void;
  hasError?: boolean;
}

const loadingSteps = [
  "Hämtar källor…",
  "Analyserar text…", 
  "Formulerar svar…"
];

export default function LoadingMessage({ onRetry, hasError = false }: LoadingMessageProps) {
  const [loadingStepIndex, setLoadingStepIndex] = useState(0);

  useEffect(() => {
    if (hasError) return;
    
    const interval = setInterval(() => {
      setLoadingStepIndex(prev => (prev + 1) % loadingSteps.length);
    }, 1500);

    return () => clearInterval(interval);
  }, [hasError]);

  if (hasError) {
    return (
      <motion.div
        className="flex justify-start"
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -20 }}
      >
        <div className="max-w-5xl mr-8">
          <div className="bg-red-50 border border-red-200 rounded-xl p-4">
            <div className="flex items-center gap-3">
              <div className="w-2 h-2 bg-red-500 rounded-full"></div>
              <span className="text-sm text-red-700">
                Kunde inte hitta ett svar just nu
              </span>
              {onRetry && (
                <button
                  onClick={onRetry}
                  className="ml-2 px-3 py-1 bg-red-600 text-white text-xs rounded-md hover:bg-red-700 transition-colors"
                >
                  Försök igen
                </button>
              )}
            </div>
          </div>
        </div>
      </motion.div>
    );
  }

  return (
    <motion.div
      className="flex justify-start"
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -20 }}
    >
      <div className="max-w-5xl mr-8">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center gap-3">
            {/* Skeleton placeholder with pulsing animation */}
            <div className="flex space-x-1">
              <div className="w-8 h-4 bg-gray-200 rounded animate-pulse"></div>
              <div className="w-16 h-4 bg-gray-200 rounded animate-pulse"></div>
              <div className="w-12 h-4 bg-gray-200 rounded animate-pulse"></div>
            </div>
            
            {/* Animated progress text */}
            <div className="flex items-center gap-2">
              <div className="flex space-x-1">
                <div className="w-1.5 h-1.5 bg-slate-400 rounded-full animate-bounce"></div>
                <div 
                  className="w-1.5 h-1.5 bg-slate-400 rounded-full animate-bounce" 
                  style={{ animationDelay: "0.1s" }}
                ></div>
                <div 
                  className="w-1.5 h-1.5 bg-slate-400 rounded-full animate-bounce" 
                  style={{ animationDelay: "0.2s" }}
                ></div>
              </div>
              <AnimatePresence mode="wait">
                <motion.span
                  key={loadingStepIndex}
                  className="text-xs text-slate-500"
                  initial={{ opacity: 0, y: -10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 10 }}
                  transition={{ duration: 0.3 }}
                >
                  {loadingSteps[loadingStepIndex]}
                </motion.span>
              </AnimatePresence>
            </div>
          </div>
        </div>
      </div>
    </motion.div>
  );
} 