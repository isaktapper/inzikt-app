"use client";

import Link from 'next/link';

export function Footer() {
  return (
    <footer className="bg-zinc-50 border-t border-zinc-200">
      <div className="mx-auto max-w-7xl px-6 py-12">
        <div className="grid grid-cols-2 gap-8 md:grid-cols-4">
          <div>
            <div className="flex items-center space-x-2 mb-4">
              <div className="h-8 w-8 rounded-lg bg-gradient-to-br from-blue-600 to-teal-500 flex items-center justify-center">
                <span className="text-white font-bold text-lg">T</span>
              </div>
              <span className="text-xl font-bold text-zinc-900">Tivet</span>
            </div>
            <p className="text-sm text-zinc-600">
              AI-assistenten för dina interna dokument
            </p>
          </div>
          
          <div>
            <h3 className="text-sm font-semibold text-zinc-900 mb-3">Produkt</h3>
            <ul className="space-y-2 text-sm text-zinc-600">
              <li><Link href="#losningar" className="hover:text-zinc-900">Lösningar</Link></li>
              <li><Link href="/pricing" className="hover:text-zinc-900">Priser</Link></li>
              <li><Link href="/demo" className="hover:text-zinc-900">Demo</Link></li>
            </ul>
          </div>
          
          <div>
            <h3 className="text-sm font-semibold text-zinc-900 mb-3">Företag</h3>
            <ul className="space-y-2 text-sm text-zinc-600">
              <li><Link href="/about" className="hover:text-zinc-900">Om oss</Link></li>
              <li><Link href="/cases" className="hover:text-zinc-900">Kundcase</Link></li>
              <li><Link href="/contact" className="hover:text-zinc-900">Kontakt</Link></li>
            </ul>
          </div>
          
          <div>
            <h3 className="text-sm font-semibold text-zinc-900 mb-3">Support</h3>
            <ul className="space-y-2 text-sm text-zinc-600">
              <li><Link href="/help" className="hover:text-zinc-900">Hjälp</Link></li>
              <li><Link href="/docs" className="hover:text-zinc-900">Dokumentation</Link></li>
              <li><Link href="/status" className="hover:text-zinc-900">Status</Link></li>
            </ul>
          </div>
        </div>
        
        <div className="mt-8 pt-8 border-t border-zinc-200 flex flex-col sm:flex-row justify-between items-center">
          <p className="text-sm text-zinc-500">
            © 2024 Tivet. Alla rättigheter förbehållna.
          </p>
          <div className="flex space-x-6 mt-4 sm:mt-0">
            <Link href="/privacy" className="text-sm text-zinc-500 hover:text-zinc-900">
              Integritet
            </Link>
            <Link href="/terms" className="text-sm text-zinc-500 hover:text-zinc-900">
              Villkor
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
} 