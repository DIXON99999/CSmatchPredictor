import { describe, expect, test } from 'bun:test'
import { clock, dayHeading, daysFromToday, melbourneDay, relativeDay, shortDate, timeUntil, tzAbbr } from './time'

// These must hold no matter what timezone the machine (or CI runner) is in.

describe('Melbourne clock', () => {
  test('summer → AEDT (UTC+11)', () => {
    expect(clock('2026-11-24T04:00:00Z')).toBe('3:00 pm AEDT')
  })

  test('winter → AEST (UTC+10)', () => {
    expect(clock('2026-06-24T04:00:00Z')).toBe('2:00 pm AEST')
  })

  test('DST starts first Sunday of October (2:00 AEST → 3:00 AEDT)', () => {
    expect(tzAbbr(new Date('2026-10-03T15:59:00Z'))).toBe('AEST') // 1:59 am AEST
    expect(tzAbbr(new Date('2026-10-03T16:00:00Z'))).toBe('AEDT') // 3:00 am AEDT
  })

  test('DST ends first Sunday of April (3:00 AEDT → 2:00 AEST)', () => {
    expect(tzAbbr(new Date('2026-04-04T15:59:00Z'))).toBe('AEDT')
    expect(tzAbbr(new Date('2026-04-04T16:00:00Z'))).toBe('AEST')
  })
})

describe('melbourneDay', () => {
  test('an evening UTC time is already the next day in Melbourne', () => {
    // 13:30 UTC on 15 Nov = 00:30 AEDT on 16 Nov
    expect(melbourneDay('2026-11-15T13:30:00Z')).toBe('2026-11-16')
    expect(melbourneDay('2026-11-15T12:59:00Z')).toBe('2026-11-15')
  })

  test('null-safe', () => expect(melbourneDay(null)).toBe('unknown'))
})

describe('relative days', () => {
  // "now" = Sat 21 Nov 2026, 10:00 am AEDT
  const now = new Date('2026-11-20T23:00:00Z')

  test('counts Melbourne calendar days, not 24h blocks', () => {
    // 11:30 pm AEDT the same day is still today; 12:30 am the next day is tomorrow
    expect(daysFromToday('2026-11-21T12:30:00Z', now)).toBe(0)
    expect(daysFromToday('2026-11-21T13:30:00Z', now)).toBe(1)
    // late evening UTC on the 15th = 16th in Melbourne → 5 days ago
    expect(daysFromToday('2026-11-15T13:30:00Z', now)).toBe(-5)
  })

  test('labels say past vs future plainly', () => {
    expect(relativeDay('2026-11-21T04:00:00Z', now)).toBe('Today')
    expect(relativeDay('2026-11-22T04:00:00Z', now)).toBe('Tomorrow')
    expect(relativeDay('2026-11-20T04:00:00Z', now)).toBe('Yesterday')
    expect(relativeDay('2026-11-24T04:00:00Z', now)).toBe('In 3 days')
    expect(relativeDay('2026-11-16T04:00:00Z', now)).toBe('5 days ago')
    expect(relativeDay('2026-12-13T04:00:00Z', now)).toBe('In 3 weeks')
    expect(relativeDay('2026-08-21T04:00:00Z', now)).toBe('3 months ago')
  })

  test('day heading = relative + Melbourne date', () => {
    expect(dayHeading('2026-11-16T04:00:00Z', now)).toMatch(/^5 days ago · Mon,? 16 Nov$/)
    expect(dayHeading('2026-11-21T04:00:00Z', now)).toMatch(/^Today · Sat,? 21 Nov$/)
  })
})

describe('shortDate', () => {
  test('uses the Melbourne date', () => expect(shortDate('2026-11-23T14:00:00Z')).toBe('24 Nov'))
  test('missing → TBA', () => expect(shortDate(null)).toBe('TBA'))
})

describe('timeUntil', () => {
  const now = Date.parse('2026-11-16T00:00:00Z')
  test('days+hours, hours+minutes, then mm:ss in the final hour', () => {
    expect(timeUntil('2026-11-23T18:30:00Z', now)).toBe('7d 18h')
    expect(timeUntil('2026-11-16T05:12:30Z', now)).toBe('5h 12m')
    expect(timeUntil('2026-11-16T00:12:34Z', now)).toBe('12:34')
  })
  test('null once started', () => expect(timeUntil('2026-11-15T23:59:00Z', now)).toBeNull())
})
