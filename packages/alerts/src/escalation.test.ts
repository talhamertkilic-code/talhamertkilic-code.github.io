import { describe, expect, it } from 'vitest';
import {
  acknowledgementBroadcast,
  decideSend,
  p1RepeatIntervalMs,
  resolutionBroadcast,
  type AlertState,
} from './escalation.js';

const t0 = new Date('2026-09-08T06:00:00Z');
const at = (minutes: number) => new Date(t0.getTime() + minutes * 60_000);

function state(over: Partial<AlertState> = {}): AlertState {
  return {
    severity: 'p1',
    acknowledged: false,
    resolved: false,
    firstSeenAt: t0,
    lastNotifiedAt: null,
    notificationCount: 0,
    ...over,
  };
}

describe('decideSend', () => {
  it('sends a p1 the first time', () => {
    expect(decideSend(state(), t0)).toEqual({ send: true, kind: 'first' });
  });

  it('keeps repeating an unacknowledged p1', () => {
    // Telegram on a silenced phone is easy to sleep through, so a p1 has to keep
    // knocking. This is the one thing Pushover would have done for us.
    const s = state({ lastNotifiedAt: t0, notificationCount: 1 });
    expect(decideSend(s, at(4)).send).toBe(false);
    expect(decideSend(s, at(6))).toEqual({ send: true, kind: 'repeat' });
  });

  it('stops the moment someone acknowledges', () => {
    // Silence is the reward for taking the alert.
    const s = state({ acknowledged: true, lastNotifiedAt: t0, notificationCount: 3 });
    expect(decideSend(s, at(120))).toEqual({ send: false, reason: 'acknowledged' });
  });

  it('says nothing more once the alert is resolved', () => {
    expect(decideSend(state({ resolved: true }), at(10))).toEqual({ send: false, reason: 'resolved' });
  });

  it('widens the p1 interval instead of hammering the channel forever', () => {
    // An operator who mutes the chat is worse off than one with no alerts.
    expect(p1RepeatIntervalMs(0)).toBe(5 * 60_000);
    expect(p1RepeatIntervalMs(6)).toBe(10 * 60_000);
    expect(p1RepeatIntervalMs(20)).toBe(30 * 60_000);
  });

  it('nudges a p2 hourly rather than every few minutes', () => {
    const s = state({ severity: 'p2', lastNotifiedAt: t0, notificationCount: 1 });
    expect(decideSend(s, at(30)).send).toBe(false);
    expect(decideSend(s, at(61)).send).toBe(true);
  });

  it('escalates a p2 nobody has touched', () => {
    const s = state({ severity: 'p2', lastNotifiedAt: t0, notificationCount: 2 });
    expect(decideSend(s, at(61))).toEqual({ send: true, kind: 'escalated' });
  });

  it('never interrupts anyone for a p3', () => {
    expect(decideSend(state({ severity: 'p3' }), t0)).toEqual({ send: false, reason: 'digest_only' });
  });
});

describe('acknowledgementBroadcast', () => {
  const phones = ['111', '222'];

  it('tells the other phone who took it', () => {
    // Two people debugging one broken parser, or both assuming the other has it,
    // are the two failure modes of a two-person on-call rota.
    const out = acknowledgementBroadcast(phones, '111', 'Talha', 'Resmî Gazete: 403');
    expect(out.chatIds).toEqual(['222']);
    expect(out.textTr).toContain('Talha üstlendi');
  });

  it('does not echo back to whoever pressed the button', () => {
    expect(acknowledgementBroadcast(phones, '222', 'Ortak', 'x').chatIds).toEqual(['111']);
  });
});

describe('resolutionBroadcast', () => {
  it('closes the loop with everyone', () => {
    // Silence after an alert is indistinguishable from a dead system.
    const out = resolutionBroadcast(['111', '222'], 'Resmî Gazete: 403', 'Talha', 12);
    expect(out.chatIds).toEqual(['111', '222']);
    expect(out.textTr).toContain('Çözüldü');
    expect(out.textTr).toContain('12 dk');
  });
});
