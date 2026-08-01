import { headers } from "next/headers";

export const requestOrigin = async (): Promise<string> => {
  const requestHeaders = await headers();
  const candidate =
    requestHeaders.get("x-forwarded-host") ??
    requestHeaders.get("host") ??
    "rulereplay.com";
  const host = /^[a-z0-9.-]+(?::\d+)?$/i.test(candidate)
    ? candidate
    : "rulereplay.com";
  const forwardedProtocol = requestHeaders
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim();
  const protocol =
    forwardedProtocol === "http" || forwardedProtocol === "https"
      ? forwardedProtocol
      : host.startsWith("localhost")
        ? "http"
        : "https";

  return `${protocol}://${host}`;
};
