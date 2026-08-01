import type { MetadataRoute } from "next";
import { docs, versions } from "@/content/docs";
import { requestOrigin } from "@/lib/request-origin";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = await requestOrigin();
  return [
    { url: origin, priority: 1 },
    ...versions.flatMap((version) =>
      docs.map((doc) => ({
        url: `${origin}/docs/${version.route}/${doc.slug}`,
        priority: version.route === "latest" ? 0.8 : 0.5,
      })),
    ),
  ];
}
