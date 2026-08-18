import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Dealership Lead Intelligence",
  description:
    "AI Sales Command Center — a prototype for triaging dealership sales leads.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
