"use client";

import { usePathname, useRouter } from "next/navigation";
import { versions } from "@/content/docs";

export function VersionPicker({ version }: { version: string }) {
  const pathname = usePathname();
  const router = useRouter();

  return (
    <div className="version-select">
      <select
        id="version"
        value={version}
        aria-label="Documentation version"
        onChange={(event) => {
          const nextVersion = event.target.value;
          const nextPath = pathname.startsWith("/docs/")
            ? pathname.replace(/^\/docs\/[^/]+/, `/docs/${nextVersion}`)
            : `/docs/${nextVersion}/getting-started`;
          router.push(nextPath);
        }}
      >
        {versions.map((item) => (
          <option value={item.route} key={item.route}>
            {item.label}
          </option>
        ))}
      </select>
    </div>
  );
}
