import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Clause — support, made clear",
  description:
    "Get a clear answer from the shop handbook, with the source behind it.",
  applicationName: "Clause",
};

export const viewport: Viewport = {
  themeColor: "#f4f5ef",
  colorScheme: "light",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
