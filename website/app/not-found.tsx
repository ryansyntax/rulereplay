import Link from "next/link";
import { SiteHeader } from "@/components/SiteHeader";

export default function NotFound() {
  return (
    <>
      <SiteHeader />
      <main className="not-found wrap">
        <p className="eyebrow">404 · unresolved authority</p>
        <h1>This page does not agree with the documentation index.</h1>
        <p>The route may have moved, or the documentation version may not exist.</p>
        <Link className="button button-primary" href="/docs/latest/getting-started">
          Return to the docs
        </Link>
      </main>
    </>
  );
}
