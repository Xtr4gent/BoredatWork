import {Preferences} from "@/components/Preferences";
import type { Metadata } from "next";
import "@fontsource-variable/dm-sans";
import "@fontsource-variable/syne";
import "./globals.css";

export const metadata: Metadata = {
  title: "Bored@Work · Office tournaments",
  description: "Vote for your favourites and follow the office tournament from the first matchup to the final.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en-CA">
      <body>{children}<Preferences/></body>
    </html>
  );
}
