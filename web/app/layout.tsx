import "./globals.css";
import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Parcel Tracker", description: "Your India and Indonesia parcels in one place" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="sticky top-0 z-20 border-b border-zinc-200/70 bg-white/80 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/80">
          <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4">
            <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
              <span className="grid h-7 w-7 place-items-center rounded-lg bg-zinc-900 text-xs text-white dark:bg-white dark:text-zinc-900">PT</span>
              Parcel Tracker
            </Link>
            <nav className="flex items-center gap-5 text-sm text-zinc-500">
              <Link href="/" className="hover:text-zinc-900 dark:hover:text-white">Shipments</Link>
              <Link href="/couriers" className="hover:text-zinc-900 dark:hover:text-white">Couriers</Link>
              <a href="/api/docs" className="hover:text-zinc-900 dark:hover:text-white">API docs</a>
            </nav>
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-4 py-8">{children}</main>
      </body>
    </html>
  );
}
