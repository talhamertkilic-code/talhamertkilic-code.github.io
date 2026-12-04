import { describe, expect, it } from 'vitest';
import { groupResetCode, renderPasswordResetCode } from './password-reset-code.js';

describe('the password reset code mail', () => {
  const rendered = renderPasswordResetCode({
    code: '01234567',
    validMinutes: 15,
    resetUrl: 'https://mevzudar.test/sifre-kurtarma',
  });

  it('shows the code grouped, in both bodies, and never in the subject', () => {
    expect(groupResetCode('01234567')).toBe('0123 4567');
    expect(rendered.textBody).toContain('0123 4567');
    expect(rendered.htmlBody).toContain('0123 4567');
    expect(rendered.subjectTr).not.toMatch(/\d/);
  });

  it('says how long it lives and what to do if nobody asked', () => {
    expect(rendered.textBody).toContain('15 dakika');
    expect(rendered.textBody).toMatch(/siz yapmadıysanız/);
  });

  it('refuses to turn a hostile link into markup', () => {
    const hostile = renderPasswordResetCode({
      code: '01234567',
      validMinutes: 15,
      resetUrl: 'javascript:alert(1)',
    });
    expect(hostile.htmlBody).not.toContain('javascript:');
  });
});
