import Link from "next/link";
import { docGroups, docs } from "@/content/docs";
import { VersionPicker } from "./VersionPicker";

export function DocNavigation({
  activeSlug,
  version,
}: {
  activeSlug: string;
  version: string;
}) {
  return (
    <aside className="docs-sidebar">
      <label htmlFor="version">Documentation version</label>
      <VersionPicker version={version} />
      <nav aria-label="Documentation">
        {docGroups.map((group) => (
          <div className="docs-nav-group" key={group}>
            <h2>{group}</h2>
            {docs
              .filter((doc) => doc.group === group)
              .map((doc) => (
                <Link
                  href={`/docs/${version}/${doc.slug}`}
                  className={doc.slug === activeSlug ? "active" : undefined}
                  aria-current={doc.slug === activeSlug ? "page" : undefined}
                  key={doc.slug}
                >
                  {doc.title}
                </Link>
              ))}
          </div>
        ))}
      </nav>
    </aside>
  );
}
