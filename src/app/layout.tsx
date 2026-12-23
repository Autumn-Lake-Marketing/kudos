import type { Metadata } from "next";
import { ROOT_TITLE } from "@/lib/meta/titles";
import { isOpenAccess, OPEN_ACCESS_BANNER } from "@/lib/open-access";
import { figtree } from "./fonts";
import "./globals.css";

/** Tabs read "Kudos – <Page>"; the home page sets no title, so its tab is just "Kudos". */
export const metadata: Metadata = {
  title: ROOT_TITLE,
  description: "Recognize your teammates.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={figtree.variable}>
      <body>
        <span className="visually-hidden" aria-live="polite" aria-atomic="true" id="navigation-status" />
        {isOpenAccess() ? (
          <div className="staging-banner" role="status">
            {OPEN_ACCESS_BANNER}
          </div>
        ) : null}
        {children}
      </body>
    </html>
  );
}
