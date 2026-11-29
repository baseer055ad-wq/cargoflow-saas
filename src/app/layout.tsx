import type { Metadata } from "next";

import "./landing.css";
import "./app.css";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || "https://cargoflowpk.xyz"),
  title: {
    default: "CargoFlow — Import & Export Workspace for Pakistan",
    template: "%s | CargoFlow",
  },
  description:
    "CargoFlow is a Pakistan-focused import and export workspace for invoices, packing lists, BL worksheets, GD preparation, freight calculations and exchange rates.",
  robots: {
    index: true,
    follow: true,
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700;800&family=Manrope:wght@400;500;600;700;800&display=swap"
          rel="stylesheet"
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
