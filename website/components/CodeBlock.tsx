export function CodeBlock({
  language,
  value,
}: {
  language: string;
  value: string;
}) {
  return (
    <div className="code-block">
      <div className="code-label">{language}</div>
      <pre>
        <code>{value}</code>
      </pre>
    </div>
  );
}
