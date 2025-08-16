"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { MessageCircle, Upload, BookOpen, BarChart3, Settings } from "lucide-react";
import { motion } from "framer-motion";

type NavItem = { 
  label: string; 
  href: string; 
  icon: React.ComponentType<{ className?: string }>;
  disabled?: boolean;
};

const MAIN: NavItem[] = [
  { label: "Ask", href: "/dashboard/ask", icon: MessageCircle },
  { label: "Upload", href: "/dashboard/upload", icon: Upload },
  { label: "Library", href: "/dashboard/library", icon: BookOpen },
];

const MORE: NavItem[] = [
  { label: "Usage", href: "/dashboard/usage", icon: BarChart3, disabled: true },
  { label: "Settings", href: "/dashboard/settings", icon: Settings, disabled: true },
];

function NavSection({ title, items }: { title: string; items: NavItem[] }) {
  const pathname = usePathname();
  
  return (
    <div>
      <div className="mb-3 text-xs font-medium uppercase tracking-wider text-slate-500">{title}</div>
      <ul className="space-y-1">
        {items.map((item) => {
          const isActive = pathname === item.href || pathname.startsWith(item.href + "/");
          const IconComponent = item.icon;
          
          return (
            <li key={item.href}>
              {item.disabled ? (
                <div className="flex items-center gap-3 px-3 py-2.5 text-slate-400 cursor-not-allowed">
                  <IconComponent className="h-4 w-4" />
                  <span className="text-sm font-medium">{item.label}</span>
                </div>
              ) : (
                <Link href={item.href}>
                  <motion.div
                    className={`
                      flex items-center gap-3 px-3 py-2.5 rounded-2xl text-sm font-medium transition-all duration-200 relative
                      ${isActive 
                        ? "bg-blue-50 text-blue-700" 
                        : "text-slate-700 hover:bg-blue-25 hover:text-blue-700"
                      }
                    `}
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.98 }}
                  >
                    {isActive && (
                      <motion.div
                        className="absolute left-0 top-0 bottom-0 w-1 bg-blue-600 rounded-r-full"
                        layoutId="activeIndicator"
                        initial={false}
                        transition={{ type: "spring", stiffness: 500, damping: 30 }}
                      />
                    )}
                    <IconComponent className="h-4 w-4" />
                    <span>{item.label}</span>
                  </motion.div>
                </Link>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export default function Sidebar() {
  return (
    <aside className="sticky top-0 h-screen w-60 bg-white border-r border-black/5 shadow-sm flex flex-col">
      {/* Logo */}
      <div className="p-6">
        <Link href="/dashboard" className="flex items-center gap-2">
          <div className="w-8 h-8 bg-blue-600 rounded-xl flex items-center justify-center">
            <span className="text-white font-bold text-sm">I</span>
          </div>
          <span className="font-serif text-xl font-semibold text-slate-900">Inzikt</span>
        </Link>
      </div>

      {/* Navigation */}
      <nav className="flex-1 px-4 space-y-8">
        <NavSection title="" items={MAIN} />
        <NavSection title="More" items={MORE} />
      </nav>

      {/* Footer */}
      <div className="p-6 border-t border-black/5">
        <p className="text-xs text-slate-500">© Inzikt</p>
      </div>
    </aside>
  );
} 