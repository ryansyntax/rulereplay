import { createHash } from 'node:crypto';
import {
  createProjectViewModel,
  createFindingViewModel,
} from '@rulereplay/view-model';
import {
  renderFindingHtml,
  renderProjectHtml,
  viewerContentSecurityPolicy,
} from '@rulereplay/viewer';
import {
  describe,
  expect,
  it,
} from 'vitest';
import {
  invariantReceipt,
  raceReceipt,
  receiptsByKind,
} from '../../view-model/test/fixtures.js';

describe('@rulereplay/viewer', () => {
  it('renders every law-specific visual inside one consistent finding shell', () => {
    const expected = {
      invariant: 'Required boundary',
      metamorph: 'Original observation',
      parity: 'Authority observations',
      atomic: 'Atomic effect commit map',
      race: 'Chronological race replay',
    } as const;
    for (const [kind, receipt] of Object.entries(
      receiptsByKind,
    )) {
      const html = renderFindingHtml(
        createFindingViewModel({ receipt }),
      );
      expect(html).toContain('What broke');
      expect(html).toContain('Minimal proof');
      expect(html).toContain('Shrinking');
      if (kind === 'race') {
        expect(html).toContain(
          'Show all shrink attempts',
        );
      }
      expect(html).toContain('Execution evidence');
      expect(html).toContain('Evidence');
      expect(html).toContain(expected[kind as keyof typeof expected]);
    }
  });

  it('escapes malicious receipt strings and ships no external assets', () => {
    const malicious = {
      ...invariantReceipt,
      description:
        '<script>alert("receipt")</script><img src=x onerror=alert(1)>',
      error: {
        ...invariantReceipt.error,
        message:
          '</pre><script>alert("evidence")</script>',
      },
    };
    const html = renderFindingHtml(
      createFindingViewModel({ receipt: malicious }),
    );
    expect(html).not.toContain(
      '<script>alert("receipt")</script>',
    );
    expect(html).not.toContain(
      '<script>alert("evidence")</script>',
    );
    expect(html).not.toMatch(/<script[^>]+\bsrc=/i);
    expect(html).not.toMatch(
      /<link[^>]+\bhref=["']https?:/i,
    );
    expect(html).toContain(
      'rel="icon" type="image/svg+xml" href="data:image/svg+xml;base64,',
    );
    expect(html).not.toMatch(/<img[^>]+\bsrc=["']https?:/i);
    expect(html).toContain(
      '&lt;script&gt;alert(&quot;receipt&quot;)&lt;/script&gt;',
    );
  });

  it('includes a strict hash-based content security policy', () => {
    const policy = viewerContentSecurityPolicy();
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("connect-src 'none'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toMatch(
      /style-src 'sha256-[A-Za-z0-9+/=]+'/,
    );
    expect(policy).toMatch(
      /script-src 'sha256-[A-Za-z0-9+/=]+'/,
    );
    expect(policy).toMatch(
      /'nonce-[A-Za-z0-9+/=]+'/,
    );
    expect(policy).not.toContain("'unsafe-inline'");
    expect(policy).not.toContain("'unsafe-eval'");

    const html = renderFindingHtml(
      createFindingViewModel({
        receipt: invariantReceipt,
      }),
    );
    const style =
      /<style[^>]*>([\s\S]*?)<\/style>/.exec(
        html,
      )?.[1];
    const script =
      /<script[^>]*>([\s\S]*?)<\/script>/.exec(
        html,
      )?.[1];
    expect(style).toBeDefined();
    expect(script).toBeDefined();
    if (style === undefined || script === undefined) {
      throw new Error('Viewer assets were not embedded.');
    }
    const digest = (source: string) =>
      createHash('sha256')
        .update(source)
        .digest('base64');
    expect(policy).toContain(
      `style-src 'sha256-${digest(style)}'`,
    );
    expect(policy).toContain(
      `script-src 'sha256-${digest(script)}'`,
    );
  });

  it('renders deterministic standalone HTML with keyboard and screen-reader structure', () => {
    const model = createFindingViewModel({
      receipt: raceReceipt,
    });
    const first = renderFindingHtml(model, {
      mode: 'static',
    });
    const second = renderFindingHtml(model, {
      mode: 'static',
    });
    expect(second).toBe(first);
    expect(first).toContain('<!doctype html>');
    expect(first).toContain('<html lang="en">');
    expect(first).toContain('Skip to finding');
    expect(first).toContain(
      'aria-label="Chronological race replay"',
    );
    expect(first).toContain('data-timeline-event');
    expect(first).toContain('aria-selected="true"');
    expect(first).toContain('prefers-reduced-motion');
    expect(first).toContain('@media print');
    expect(first).toContain('Static report');
    expect(first).toContain(
      '<template data-lazy-json>',
    );
    expect(first).toContain(raceReceipt.createdAt);

    const local = renderFindingHtml(model, {
      mode: 'local',
    });
    expect(local).toContain('data-download-report');
    expect(local).toContain(
      `${raceReceipt.id}.html`,
    );
  });

  it('keeps integrity limits and sharing risk visible', () => {
    const html = renderFindingHtml(
      createFindingViewModel({ receipt: raceReceipt }),
    );
    expect(html).toContain('Origin not attested');
    expect(html).toContain('Failure identity recorded');
    expect(html).toContain('Redacted paths');
    expect(html).toContain(
      'Review redacted fields before sharing',
    );
  });

  it('groups large histories before rendering the document', () => {
    const receipt = {
      ...raceReceipt,
      history: Array.from(
        { length: 2_413 },
        (_, index) => ({
          id: `history-${String(index)}`,
          type: 'event',
          actor: `Worker ${String(index % 4)}`,
          label: `Recorded event ${String(index)}`,
        }),
      ),
    };
    const startedAt = performance.now();
    const html = renderFindingHtml(
      createFindingViewModel({ receipt }),
    );
    const durationMs = performance.now() - startedAt;
    expect(html).toContain(
      '2413 incidental recorded events are hidden by default',
    );
    expect(
      html.match(/data-timeline-event=/g),
    ).toHaveLength(2_414);
    expect(durationMs).toBeLessThan(2_000);
  });

  it('renders a deterministic, filterable project investigation index', () => {
    const first = createFindingViewModel({
      receipt: raceReceipt,
    });
    const second = createFindingViewModel({
      receipt: {
        ...raceReceipt,
        id: 'RULEREPLAY-0043',
        createdAt: '2026-07-29T10:42:18.114Z',
        replay:
          'npx rulereplay replay RULEREPLAY-0043',
      },
    });
    const project = createProjectViewModel({
      findings: [first, second],
    });
    const firstHtml = renderProjectHtml(project, {
      mode: 'static',
    });
    const secondHtml = renderProjectHtml(project, {
      mode: 'static',
    });

    expect(secondHtml).toBe(firstHtml);
    expect(firstHtml).toContain('Behavioural findings');
    expect(firstHtml).toContain('Run summaries');
    expect(firstHtml).toContain('Recurring failures');
    expect(firstHtml).toContain('Law history');
    expect(firstHtml).toContain('data-project-search');
    expect(firstHtml).toContain(
      'data-project-filter="replay"',
    );
    expect(firstHtml).toContain(
      'findings/RULEREPLAY-0042.html',
    );
    expect(firstHtml).toContain('2 findings');
    expect(firstHtml).not.toMatch(
      /<script[^>]+\bsrc=/i,
    );
  });
});
