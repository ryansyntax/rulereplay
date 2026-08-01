import { redirect } from "next/navigation";
import { isVersion } from "@/content/docs";

export default async function VersionIndex({
  params,
}: {
  params: Promise<{ version: string }>;
}) {
  const { version } = await params;
  redirect(
    isVersion(version)
      ? `/docs/${version}/getting-started`
      : "/docs/latest/getting-started",
  );
}
