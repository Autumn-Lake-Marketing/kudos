import type { Metadata } from "next";
import { isOpenAccess, OPEN_ACCESS_BANNER } from "@/lib/open-access";
import "./globals.css";

export const metadata: Metadata = {
  title: "Kudos",
  description: "Recognize your teammates.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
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
