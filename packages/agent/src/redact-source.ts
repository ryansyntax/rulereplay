const SENSITIVE_ASSIGNMENT =
  /((?:["'`])?\b(?:password|passwd|token|secret|api[_-]?key|authorization|cookie|private[_-]?key)\b(?:["'`])?\s*[:=]\s*)(["'`])(?:\\.|(?!\2)[\s\S])*?\2/gi;

const BEARER_TOKEN = /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi;
const QUERY_CREDENTIAL =
  /([?&](?:access_token|api_key|password|secret|token)=)[^&#\s"'`]+/gi;

export const redactSourceText = (text: string): string =>
  text
    .replace(
      SENSITIVE_ASSIGNMENT,
      (_match, prefix: string, quote: string) =>
        `${prefix}${quote}[REDACTED]${quote}`,
    )
    .replace(QUERY_CREDENTIAL, '$1[REDACTED]')
    .replace(BEARER_TOKEN, 'Bearer [REDACTED]');
