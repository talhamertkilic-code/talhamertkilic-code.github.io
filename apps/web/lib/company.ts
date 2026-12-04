import { CONTACT } from './product';

/**
 * Who stands behind the product, as every legal page states it.
 *
 * Each field is here because a rule asks for it, and not every rule asks for
 * every field (checked 2026-10-09):
 *
 *   KVKK m.10, Aydınlatma Tebliği        the controller's name and an address a
 *                                        written application can reach
 *   E-ticaret Yönetmeliği m.5 (2023)     KEP, e-mail and telephone for every
 *                                        provider; for a merchant also the trade
 *                                        name, MERSİS number and head office
 *
 * So the KVKK notice, the terms and the processing agreement print the name,
 * the address and the e-mail, and link to /iletisim#kunye for the rest - the
 * one page that carries everything, which is where the e-commerce rules want
 * it. A KEP address or a telephone number then changes on one page, not in
 * three texts every firm would have to accept again.
 *
 * None of the facts is known yet - the company that will sign these contracts
 * has not been set up - and a legal page that invents them is worse than one
 * that admits the gap.
 *
 * So every unknown is `null`, and the pages render a null as a visible
 * "doldurulacak" marker rather than as an empty string: a missing MERSİS number
 * that nobody can see is a missing MERSİS number that ships.
 *
 * These are our own company's public details, not anything collected from a
 * customer. Only what a site is required to show is here: no tax office and no
 * tax number, which no page needs (removed 2026-09-13).
 */
export interface Company {
  /** Ticaret sicilindeki unvan. */
  legalNameTr: string | null;
  /** The brand, which is what people call us. */
  brandTr: string;
  addressTr: string | null;
  mersisNo: string | null;
  kepAddress: string | null;
  phone: string | null;
  email: string;
  // No jurisdiction field. A forum clause (HMK m.17) binds only merchants and
  // public bodies, and a lawyer or an avukatlık ortaklığı is neither (Av.K
  // m.44), so a court named here would have been void against most of the
  // people who accept the terms. The terms leave it to the general rules.
}

export const COMPANY: Company = {
  legalNameTr: null,
  brandTr: 'Mevzudar',
  addressTr: null,
  mersisNo: null,
  kepAddress: null,
  phone: null,
  email: CONTACT.email,
};

/**
 * Where the legal texts stand.
 *
 * `draft` puts a notice at the top of every legal page. They were written from
 * the running system - its data categories, retention table, processors - but
 * CLAUDE.md and the KVKK programme both reserve the final word for a lawyer who
 * specialises in KVKK and ETK, and until that review the pages say so. Flip to
 * `reviewed` with the review date once it has happened.
 */
export const LEGAL_REVIEW: { status: 'draft' | 'reviewed'; reviewedAt: string | null } = {
  status: 'draft',
  reviewedAt: null,
};

/** The date printed as "Son güncelleme" on the legal texts. */
export const LEGAL_UPDATED_AT = '2026-10-09';

/** True once every field a legal page prints is filled in. */
export function companyIsComplete(company: Company = COMPANY): boolean {
  return Object.values(company).every((value) => value !== null);
}
