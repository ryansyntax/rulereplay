import Image from "next/image";
import Link from "next/link";
import { Search } from "./Search";

export function SiteHeader({ version = "latest" }: { version?: string }) {
  return (
    <header className="site-header">
      <div className="wrap header-inner">
        <Link className="wordmark" href="/" aria-label="RuleReplay home">
          <span className="wordmark-logo" aria-hidden="true">
            <Image
              src="/rulereplay-logo.png"
              alt=""
              width={256}
              height={256}
              unoptimized
            />
          </span>
          RuleReplay
        </Link>
        <nav aria-label="Primary">
          <Link href={`/docs/${version}/getting-started`}>Docs</Link>
          <Link href={`/docs/${version}/choose-a-law`}>Choose a law</Link>
          <Link href={`/docs/${version}/api-typescript`}>API</Link>
        </nav>
        <Search version={version} />
      </div>
    </header>
  );
}
