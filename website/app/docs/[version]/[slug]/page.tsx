import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CodeBlock } from "@/components/CodeBlock";
import { DocNavigation } from "@/components/DocNavigation";
import { SiteHeader } from "@/components/SiteHeader";
import { docs, getDoc, isVersion, versions } from "@/content/docs";

type PageProps = {
  params: Promise<{ version: string; slug: string }>;
};

export function generateStaticParams() {
  return versions.flatMap((version) =>
    docs.map((doc) => ({ version: version.route, slug: doc.slug })),
  );
}

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const doc = getDoc(slug);

  return doc
    ? { title: doc.title, description: doc.description }
    : { title: "Documentation" };
}

export default async function DocumentationPage({ params }: PageProps) {
  const { version, slug } = await params;
  const doc = getDoc(slug);
  if (!doc || !isVersion(version)) notFound();

  const index = docs.findIndex((page) => page.slug === slug);
  const previous = docs[index - 1];
  const next = docs[index + 1];
  const displayVersion = version === "latest" ? "0.1" : version.slice(1);

  return (
    <>
      <SiteHeader version={version} />
      <div className="docs-layout wrap">
        <DocNavigation activeSlug={slug} version={version} />
        <main className="doc-page">
          <div className="doc-breadcrumbs">
            <Link href="/">RuleReplay</Link>
            <span>/</span>
            <span>{doc.group}</span>
          </div>
          <header className="doc-header">
            <p className="eyebrow">{doc.group}</p>
            <h1>{doc.title}</h1>
            <p>{doc.description}</p>
            <span>{`${doc.readTime} read · Version ${displayVersion}`}</span>
          </header>
          <div className="doc-content">
            {doc.sections.map((section) => (
              <section id={section.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")} key={section.title}>
                <h2>{section.title}</h2>
                {section.paragraphs?.map((paragraph) => (
                  <p key={paragraph}>{paragraph}</p>
                ))}
                {section.bullets && (
                  <ul>
                    {section.bullets.map((bullet) => (
                      <li key={bullet}>{bullet}</li>
                    ))}
                  </ul>
                )}
                {section.code && <CodeBlock {...section.code} />}
                {section.callout && (
                  <aside className="callout">
                    <strong>Field note</strong>
                    <p>{section.callout}</p>
                  </aside>
                )}
              </section>
            ))}
          </div>
          <nav className="doc-pagination" aria-label="Previous and next pages">
            {previous ? (
              <Link href={`/docs/${version}/${previous.slug}`}>
                <span>Previous</span>
                {previous.title}
              </Link>
            ) : <span />}
            {next ? (
              <Link href={`/docs/${version}/${next.slug}`}>
                <span>Next</span>
                {next.title}
              </Link>
            ) : <span />}
          </nav>
        </main>
        <aside className="on-this-page">
          <strong>On this page</strong>
          {doc.sections.map((section) => {
            const id = section.title.toLowerCase().replace(/[^a-z0-9]+/g, "-");
            return <a href={`#${id}`} key={id}>{section.title}</a>;
          })}
        </aside>
      </div>
    </>
  );
}
