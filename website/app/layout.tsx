import type { Metadata } from "next";
import { requestOrigin } from "@/lib/request-origin";
import "./globals.css";

const description =
  "Executable laws for applications that must agree. Find contradictions across services, databases, routes, workers, and user interfaces.";

export const generateMetadata = async (): Promise<Metadata> => {
  const origin = await requestOrigin();
  const socialImage = new URL("/og.png", origin).toString();

  return {
    title: {
      default: "RuleReplay — executable application laws",
      template: "%s · RuleReplay",
    },
    description,
    applicationName: "RuleReplay",
    category: "developer tools",
    icons: {
      icon: [
        {
          url: "/favicon.ico",
          type: "image/x-icon",
          sizes: "64x64",
        },
        {
          url: "/icon.png",
          type: "image/png",
          sizes: "64x64",
        },
      ],
      shortcut: "/favicon.ico",
    },
    openGraph: {
      type: "website",
      siteName: "RuleReplay",
      title: "RuleReplay — executable application laws",
      description,
      images: [{ url: socialImage, width: 1200, height: 630 }],
    },
    twitter: {
      card: "summary_large_image",
      title: "RuleReplay — executable application laws",
      description,
      images: [socialImage],
    },
  };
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
