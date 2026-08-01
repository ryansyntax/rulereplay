import {
  RuleReplayConfigurationError,
} from '@rulereplay/core';
import type {
  Locator,
  Page,
} from 'playwright';

export type VisibleValueKind =
  | 'text'
  | 'texts'
  | 'value'
  | 'attribute'
  | 'visible'
  | 'count'
  | 'checked';

export type VisibleField =
  | string
  | Locator
  | {
      selector?: string;
      testId?: string;
      locator?: Locator;
      kind?: VisibleValueKind;
      attribute?: string;
      trim?: boolean;
      sort?: boolean;
    };

const isLocator = (value: VisibleField): value is Locator =>
  typeof value === 'object' &&
  value !== null &&
  'allInnerTexts' in value &&
  typeof (value as { allInnerTexts?: unknown }).allInnerTexts ===
    'function';

const normalizeText = (
  value: string,
  trim: boolean,
): string =>
  trim ? value.replace(/\s+/g, ' ').trim() : value;

const fieldLocator = (
  page: Page,
  field: VisibleField,
): {
  locator: Locator;
  kind: VisibleValueKind;
  attribute?: string;
  trim: boolean;
  sort: boolean;
} => {
  if (typeof field === 'string') {
    return {
      locator: page.locator(field),
      kind: 'text',
      trim: true,
      sort: false,
    };
  }
  if (isLocator(field)) {
    return {
      locator: field,
      kind: 'text',
      trim: true,
      sort: false,
    };
  }
  const sources = [
    field.locator !== undefined,
    field.selector !== undefined,
    field.testId !== undefined,
  ].filter(Boolean);
  if (sources.length !== 1) {
    throw new RuleReplayConfigurationError(
      'A visible-state field requires exactly one of locator, selector, or testId.',
    );
  }
  const locator =
    field.locator ??
    (field.testId
      ? page.getByTestId(field.testId)
      : page.locator(field.selector ?? ''));
  return {
    locator,
    kind: field.kind ?? 'text',
    ...(field.attribute
      ? { attribute: field.attribute }
      : {}),
    trim: field.trim ?? true,
    sort: field.sort ?? false,
  };
};

const readVisibleField = async (
  page: Page,
  field: VisibleField,
): Promise<unknown> => {
  const resolved = fieldLocator(page, field);
  switch (resolved.kind) {
    case 'text':
      return normalizeText(
        await resolved.locator.innerText(),
        resolved.trim,
      );
    case 'texts': {
      const values = (
        await resolved.locator.allInnerTexts()
      ).map(value => normalizeText(value, resolved.trim));
      return resolved.sort ? values.sort() : values;
    }
    case 'value':
      return normalizeText(
        await resolved.locator.inputValue(),
        resolved.trim,
      );
    case 'attribute':
      if (!resolved.attribute) {
        throw new RuleReplayConfigurationError(
          'A visible-state attribute field requires attribute.',
        );
      }
      return resolved.locator.getAttribute(resolved.attribute);
    case 'visible':
      return resolved.locator.isVisible();
    case 'count':
      return resolved.locator.count();
    case 'checked':
      return resolved.locator.isChecked();
  }
};

export const observeVisibleState = async <
  TSchema extends Readonly<Record<string, VisibleField>>,
>(
  page: Page,
  schema: TSchema,
): Promise<{ [K in keyof TSchema]: unknown }> => {
  const entries = await Promise.all(
    Object.entries(schema).map(async ([name, field]) => [
      name,
      await readVisibleField(page, field),
    ]),
  );
  return Object.fromEntries(entries) as {
    [K in keyof TSchema]: unknown;
  };
};
