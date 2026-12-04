import { containsTurkishNationalId } from './resmi-gazete/parse-ilanlar.js';

/**
 * What a published court decision may carry that we must not pass on.
 *
 * Yargıtay and Danıştay publish their decisions anonymised - "Davacı: …",
 * "… Bakanlığı" - but not everything identifying goes. Danıştay prints each
 * party's UETS code (the national e-notification address), and a lawyer's or a
 * party's e-mail or KEP address turns up now and then. Those are removed before
 * the text is stored or read by a model (red line #1): they identify people and
 * say nothing about the law.
 *
 * A text that still carries a T.C. kimlik number is not summarised at all - it
 * is recorded and linked, like the Gazette's registry notices.
 */

const UETS = /UETS\s*(?:Kodu|Adresi)?\s*:?\s*[\d]{3,}(?:[-\s]\d{3,}){1,5}(?:\s*\(E-?Tebligat\))?/gi;
const EMAIL = /[\p{L}\d._%+-]+@[\p{L}\d.-]+\.[\p{L}]{2,}/gu;

/** The decision's text with e-notification codes and addresses taken out. */
export function scrubCourtText(text: string): string {
  return text
    .replace(UETS, '[e-tebligat adresi çıkarıldı]')
    .replace(EMAIL, '[e-posta adresi çıkarıldı]')
    .replace(/[ \t]+\n/g, '\n');
}

/**
 * A reason not to summarise a decision, or null.
 *
 * Two reasons. A T.C. kimlik number: red line #1. And a decision that is only
 * procedure - a General Assembly sending the file back to a chamber, or
 * returning it unexamined. There are dozens of those a week, each a page long;
 * summarising them would fill a firm's inbox with "the file was sent to the
 * 3rd Civil Chamber" and teach the lawyer to stop opening the source.
 */
export function courtDecisionGuard(text: string): string | null {
  if (containsTurkishNationalId(text)) {
    return 'Kişisel veri (T.C. kimlik numarası) içeriyor — modele gönderilmedi, bağlantı verildi';
  }
  const procedural =
    /(dairesine|daireye)\s+gönderilmesine|gönderilmelidir|dosyanın\s+.{0,60}iadesine|incelenmeksizin\s+iadesine|yapılacak\s+bir\s+işlem\s+bulunmamaktadır/i;
  if (text.length < 3500 && procedural.test(text.toLocaleLowerCase('tr'))) {
    return 'Usule ilişkin karar (dosya daireye gönderildi ya da iade edildi) — özetlenmedi';
  }
  return null;
}
