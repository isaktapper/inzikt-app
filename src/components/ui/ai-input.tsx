import * as React from "react"
import { useState, useEffect, useRef } from "react"
import { Send } from "lucide-react"
import { motion, AnimatePresence } from "framer-motion"

interface AIInputFieldProps {
  onSubmit?: (message: string) => void;
  placeholder?: string;
  disabled?: boolean;
  placeholders?: string[];
}

const DEFAULT_PLACEHOLDERS = [
  "Fråga om företagets policyer...",
  "Sök i kunskapsbasen...",
  "Hur skickar jag en förfrågan?",
  "Vilka är kontorstidemarna?",
  "Hitta information om förmåner...",
  "Hjälp mig med introduktionsprocessen...",
]

const AIInputField = ({ 
  onSubmit, 
  placeholder, 
  disabled = false, 
  placeholders = DEFAULT_PLACEHOLDERS 
}: AIInputFieldProps) => {
  const [placeholderIndex, setPlaceholderIndex] = useState(0)
  const [showPlaceholder, setShowPlaceholder] = useState(true)
  const [isActive, setIsActive] = useState(false)
  const [inputValue, setInputValue] = useState("")
  const wrapperRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  // Use custom placeholder if provided, otherwise cycle through placeholders
  const shouldCyclePlaceholders = !placeholder && placeholders.length > 0

  // Cycle placeholder text when input is inactive
  useEffect(() => {
    if (!shouldCyclePlaceholders || isActive || inputValue || disabled) return

    const interval = setInterval(() => {
      setShowPlaceholder(false)
      setTimeout(() => {
        setPlaceholderIndex((prev) => (prev + 1) % placeholders.length)
        setShowPlaceholder(true)
      }, 400)
    }, 3000)

    return () => clearInterval(interval)
  }, [isActive, inputValue, disabled, shouldCyclePlaceholders, placeholders.length])

  // Close input when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        wrapperRef.current &&
        !wrapperRef.current.contains(event.target as Node)
      ) {
        if (!inputValue) setIsActive(false)
      }
    }

    document.addEventListener("mousedown", handleClickOutside)
    return () => document.removeEventListener("mousedown", handleClickOutside)
  }, [inputValue])

  const handleActivate = () => {
    if (disabled) return
    setIsActive(true)
    setTimeout(() => {
      inputRef.current?.focus()
    }, 100)
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (inputValue.trim() && !disabled) {
      if (onSubmit) {
        onSubmit(inputValue)
      } else {
        console.log("Sending message:", inputValue)
      }
      setInputValue("")
      setIsActive(false)
    }
  }

  const containerVariants = {
    collapsed: {
      height: 60,
      boxShadow: "0 4px 20px 0 rgba(0,0,0,0.1), 0 0 0 1px rgba(59, 130, 246, 0.3)",
      transition: { type: "spring" as const, stiffness: 120, damping: 18 },
    },
    expanded: {
      height: 60,
      boxShadow: "0 8px 32px 0 rgba(0,0,0,0.15), 0 0 0 2px rgba(59, 130, 246, 0.5)",
      transition: { type: "spring" as const, stiffness: 120, damping: 18 },
    },
  }

  const placeholderContainerVariants = {
    initial: {},
    animate: { transition: { staggerChildren: 0.025 } },
    exit: { transition: { staggerChildren: 0.015, staggerDirection: -1 } },
  }

  const letterVariants = {
    initial: {
      opacity: 0,
      filter: "blur(12px)",
      y: 10,
    },
    animate: {
      opacity: 1,
      filter: "blur(0px)",
      y: 0,
      transition: {
        opacity: { duration: 0.25 },
        filter: { duration: 0.4 },
        y: { type: "spring" as const, stiffness: 80, damping: 20 },
      },
    },
    exit: {
      opacity: 0,
      filter: "blur(12px)",
      y: -10,
      transition: {
        opacity: { duration: 0.2 },
        filter: { duration: 0.3 },
        y: { type: "spring" as const, stiffness: 80, damping: 20 },
      },
    },
  }

  const glowVariants = {
    collapsed: {
      opacity: 0.6,
      scale: 1,
    },
    expanded: {
      opacity: 1,
      scale: 1.02,
    },
  }

  // Get the current placeholder text
  const getCurrentPlaceholder = () => {
    if (placeholder) return placeholder
    if (shouldCyclePlaceholders) return placeholders[placeholderIndex]
    return "Type your message..."
  }

  return (
    <div className="w-full relative">
      <div className="w-full max-w-4xl mx-auto relative">
        {/* Glowing background effect */}
        <motion.div
          className="absolute inset-0 rounded-full bg-gradient-to-r from-blue-400 via-purple-500 to-blue-600 opacity-20 blur-xl"
          variants={glowVariants}
          animate={isActive || inputValue ? "expanded" : "collapsed"}
          initial="collapsed"
        />
        
        <motion.div
          ref={wrapperRef}
          className={`relative w-full bg-background border border-border rounded-full overflow-hidden cursor-text ${
            disabled ? 'opacity-50 cursor-not-allowed' : ''
          }`}
          variants={containerVariants}
          animate={isActive || inputValue ? "expanded" : "collapsed"}
          initial="collapsed"
          onClick={handleActivate}
          style={{
            background: "linear-gradient(135deg, rgba(255,255,255,0.95) 0%, rgba(248,250,252,0.95) 100%)",
          }}
        >
          <form onSubmit={handleSubmit} className="flex items-center w-full h-full">
            <div className="flex-1 relative px-6 py-4">
              <input
                ref={inputRef}
                type="text"
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                disabled={disabled}
                className="w-full border-0 outline-0 bg-transparent text-foreground text-base placeholder:text-muted-foreground disabled:cursor-not-allowed"
                style={{ position: "relative", zIndex: 1 }}
                onFocus={handleActivate}
                placeholder={!shouldCyclePlaceholders ? getCurrentPlaceholder() : ""}
              />
              
              {/* Animated placeholder */}
              {shouldCyclePlaceholders && (
                <div className="absolute left-6 top-0 w-full h-full pointer-events-none flex items-center">
                  <AnimatePresence mode="wait">
                    {showPlaceholder && !isActive && !inputValue && !disabled && (
                      <motion.span
                        key={placeholderIndex}
                        className="absolute left-0 top-1/2 -translate-y-1/2 text-muted-foreground select-none pointer-events-none"
                        style={{
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          zIndex: 0,
                        }}
                        variants={placeholderContainerVariants}
                        initial="initial"
                        animate="animate"
                        exit="exit"
                      >
                        {getCurrentPlaceholder()
                          .split("")
                          .map((char, i) => (
                            <motion.span
                              key={i}
                              variants={letterVariants}
                              style={{ display: "inline-block" }}
                            >
                              {char === " " ? "\u00A0" : char}
                            </motion.span>
                          ))}
                      </motion.span>
                    )}
                  </AnimatePresence>
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={!inputValue.trim() || disabled}
              className="flex items-center justify-center w-10 h-10 mr-2 bg-foreground hover:bg-foreground/90 text-background rounded-full transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed"
              title="Send message"
            >
              <Send size={18} />
            </button>
          </form>
        </motion.div>
      </div>
    </div>
  )
}

export { AIInputField };
export default AIInputField; 