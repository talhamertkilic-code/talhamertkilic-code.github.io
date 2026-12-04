import {
  LIVE_SOURCE_COUNT,
  PLANS,
  PLAN_COMPARISON,
  VIA_GAZETTE_COUNT,
  type ComparisonCell,
  type ComparisonRow,
  type Plan,
} from '../product';
import type { SiteCopy } from './index';

/**
 * The comparison table, in the reader's language.
 *
 * Which plan has what is decided in `product.ts` from the entitlements, and
 * that answer is the same in every language. What changes here is only how a
 * row is named and how a figure is said - "Sınırsız", "Unlimited",
 * "Unbegrenzt".
 *
 * A row's label comes from `capabilities` when the row is a capability, so the
 * landing page's desks and this table cannot name the same thing differently.
 */

export interface ComparisonRowText {
  key: string;
  label: string;
  cells: Record<Plan['key'], ComparisonCell>;
}

export interface ComparisonGroupText {
  key: string;
  title: string;
  rows: ComparisonRowText[];
}

function label(row: ComparisonRow, copy: SiteCopy): string {
  const capability = copy.capabilities[row.key];
  if (capability) return capability.name;
  if (row.key === 'sources') return copy.comparison.rows.sources(LIVE_SOURCE_COUNT, VIA_GAZETTE_COUNT);
  const rows = copy.comparison.rows as unknown as Record<string, string | undefined>;
  return rows[row.key] ?? row.labelTr;
}

/**
 * A figure, said in the reader's language.
 *
 * Marks and dashes need no translation and pass straight through; the few
 * rows that print a number or a word are computed from the plan rather than
 * from the Turkish string, so a new language cannot inherit "Sınırsız".
 */
function cell(row: ComparisonRow, plan: Plan, copy: SiteCopy): ComparisonCell {
  const value = row.cells[plan.key];
  if (typeof value === 'boolean') return value;
  switch (row.key) {
    case 'seats':
      return plan.seats === null ? copy.comparison.unlimited : String(plan.seats);
    case 'client-count':
      return plan.clientLimit === null ? copy.comparison.unlimited : String(plan.clientLimit);
    case 'trial':
      return plan.trialDays ? copy.comparison.trial(plan.trialDays) : copy.comparison.byArrangement;
    default:
      return value;
  }
}

export function comparisonText(copy: SiteCopy): ComparisonGroupText[] {
  return PLAN_COMPARISON.map((group) => ({
    key: group.key,
    title: copy.comparison.groups[group.key] ?? group.titleTr,
    rows: group.rows.map((row) => ({
      key: row.key,
      label: label(row, copy),
      cells: Object.fromEntries(PLANS.map((plan) => [plan.key, cell(row, plan, copy)])) as Record<
        Plan['key'],
        ComparisonCell
      >,
    })),
  }));
}
