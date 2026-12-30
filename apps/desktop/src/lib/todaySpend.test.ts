import { describe, expect, it } from 'vitest';
import { elapsedTodayMs, hourlyRate, MIN_RATE_HOURS, todaySpendView } from './todaySpend';

const at = (hours: number, minutes = 0, seconds = 0): Date => new Date(2026, 11, 30, hours, minutes, seconds);

describe('todaySpendView', () => {
  it('shows the active backend\'s own spend and today\'s average hourly rate', () => {
    const view = todaySpendView('deepseek', {
      deepseek: { usd: 14.62 },
      copilot: { usd: 0, credits: 3_000 },
      openrouter: { usd: 99 },
    }, at(8));
    expect(view?.today).toBe('$14.62 today');
    expect(view?.rate).toBe('$1.83/hour');
    expect(view?.title).toContain('every DeepSeek session since midnight: $14.62');
    expect(view?.title).toContain('$1.83/hour over the 8h 0m elapsed so far');
  });

  it('shows nothing when the active backend has spent nothing, even if another one has', () => {
    const byBackend = { openrouter: { usd: 3 }, copilot: { usd: 0, credits: 500 } };
    expect(todaySpendView('deepseek', byBackend, at(8))).toBeNull();
    expect(todaySpendView('copilot', { openrouter: { usd: 3 } }, at(8))).toBeNull();
    expect(todaySpendView('deepseek', undefined, at(8))).toBeNull();
    expect(todaySpendView('deepseek', {}, at(8))).toBeNull();
  });

  it('counts Copilot credits as dollars', () => {
    const view = todaySpendView('copilot', { copilot: { usd: 0, credits: 300 } }, at(8));
    expect(view?.today).toBe('$3.00 today');
    expect(view?.rate).toBe('$0.38/hour');
    expect(view?.title).toContain('every Copilot session since midnight: $3.00');
  });

  it('averages over at least the first hour so just after midnight is not absurd', () => {
    expect(hourlyRate(0.42, 0)).toBe(0.42);
    expect(hourlyRate(0.42, elapsedTodayMs(at(0, 20)))).toBe(0.42);
    expect(hourlyRate(0.42, elapsedTodayMs(at(2)))).toBeCloseTo(0.21, 12);
    const view = todaySpendView('deepseek', { deepseek: { usd: 0.42 } }, at(0, 20));
    expect(view?.today).toBe('$0.42 today');
    expect(view?.rate).toBe('$0.42/hour');
    expect(view?.title).toContain('an average of $0.42/hour over the first hour (20m elapsed)');
    expect(MIN_RATE_HOURS).toBe(1);
  });

  it('names the active backend and the elapsed time in the tooltip', () => {
    const view = todaySpendView('openrouter', { openrouter: { usd: 0.42 } }, at(5, 12));
    expect(view?.title).toContain('every OpenRouter session since midnight: $0.42');
    expect(view?.title).toContain('over the 5h 12m elapsed so far');
    expect(view?.ariaLabel).toBe(view?.title);
  });

  it('shows a rate below a cent with enough decimals to stay nonzero', () => {
    const view = todaySpendView('deepseek', { deepseek: { usd: 0.004 } }, at(8));
    expect(view?.rate).toBe('$0.0005/hour');
  });

  it('leaves out the rate when nothing has been spent', () => {
    expect(todaySpendView('deepseek', { deepseek: { usd: 0 } }, at(8))).toBeNull();
  });
});

describe('elapsedTodayMs', () => {
  it('counts from local midnight', () => {
    expect(elapsedTodayMs(at(0, 0, 0))).toBe(0);
    expect(elapsedTodayMs(at(8, 30))).toBe(8.5 * 3_600_000);
  });
});
