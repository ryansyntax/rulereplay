# Security policy

RuleReplay tests application guarantees and may execute user-authored callbacks
against databases, browsers, workers, and framework containers. Treat law files
and project configuration with the same trust as application code.

## Supported versions

Before 1.0, security fixes are released only on the newest published RuleReplay
version. The `main` branch receives fixes first but is not a supported release.
Older pre-1.0 versions do not receive backports.

After 1.0, this table will name every maintained release line explicitly.

| Release | Security fixes |
| --- | --- |
| Latest published version | Supported |
| `main` | Development only |
| Older pre-1.0 versions | Not supported |

The runtime and adapter versions tested with each release are defined in
[`config/compatibility.json`](config/compatibility.json).

## Reporting a vulnerability

Do not disclose suspected vulnerabilities in a public issue, discussion, pull
request, test fixture, or receipt.

Use the repository’s **Security** tab and select **Report a vulnerability** to
open a private GitHub security advisory. Include:

- the affected RuleReplay package and version;
- the execution environment and relevant adapter;
- the smallest safe reproduction you can provide;
- the expected and observed security boundary;
- the likely impact and any known workaround;
- whether the issue is already public or under active exploitation.

If private vulnerability reporting is unavailable, contact a maintainer
privately through the repository organization’s verified contact channel and
ask for a secure disclosure route. Do not include exploit details in that first
message.

## Response and disclosure

These are best-effort targets, not a service-level agreement:

- acknowledge a complete report within three business days;
- provide an initial severity assessment within seven business days;
- send an update at least every fourteen days while remediation is active;
- coordinate a release and disclosure date with the reporter.

Maintainers may request up to 90 days before public disclosure when a fix,
release coordination, or downstream notification is still in progress. Once a
fix is available, the project will publish an advisory describing affected
versions, impact, remediation, and credit unless the reporter prefers to remain
anonymous.

## Scope

Examples of in-scope reports include:

- receipt or diagnostic output leaking secrets after redaction;
- path traversal outside the configured repository or evidence directories;
- unsafe database cleanup beyond RuleReplay-owned resources;
- protocol input bypassing size, shape, or portable-value validation;
- untrusted package or workflow publication;
- command injection in CLI, verification, or agent boundaries;
- cross-case state leakage that violates documented isolation.

General product bugs, missing checks in an application’s own laws, and unsafe
callbacks supplied by an already trusted project are not vulnerabilities in
RuleReplay. Report those through the normal support or bug channels.
