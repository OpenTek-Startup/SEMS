import { checkLine, checkPolicy, DEFAULT_POLICY, localNow, statusForCheckIn, summarise, type RecordRow } from './staff-attendance-rules';

describe('staff attendance rules', () => {
  it('reads the clock in the school time zone', () => {
    // 06:50 UTC is 07:50 in Douala (UTC+1)
    expect(localNow(new Date('2026-12-07T06:50:00Z'), 'Africa/Douala')).toEqual({ day: '2026-12-07', time: '07:50' });
    expect(localNow(new Date('2026-12-07T23:30:00Z'), 'Africa/Douala')).toEqual({ day: '2026-12-08', time: '00:30' });
  });

  it('checks the policy and lateness', () => {
    expect(checkPolicy(DEFAULT_POLICY)).toBeNull();
    expect(checkPolicy({ ...DEFAULT_POLICY, endTime: '07:00' })?.code).toBe('POLICY_INVALID');
    expect(checkPolicy({ ...DEFAULT_POLICY, timeZone: 'Mars/Olympus' })?.code).toBe('POLICY_INVALID');
    expect(statusForCheckIn('07:40', DEFAULT_POLICY)).toBe('present');
    expect(statusForCheckIn('07:41', DEFAULT_POLICY)).toBe('late');
  });

  it('checks a line of the register', () => {
    const line = (l: Parameters<typeof checkLine>[0]) => {
      const r = checkLine(l, DEFAULT_POLICY);
      return r.ok ? r.line : r.problem.code;
    };
    expect(line({ status: 'present', checkIn: '07:55', checkOut: '15:40' })).toEqual({ status: 'late', checkIn: '07:55', checkOut: '15:40' });
    expect(line({ status: 'late', checkIn: '07:20' })).toEqual({ status: 'present', checkIn: '07:20', checkOut: null });
    expect(line({ status: 'present' })).toEqual({ status: 'present', checkIn: null, checkOut: null });
    expect(line({ status: 'absent', checkIn: '07:20' })).toBe('TIME_INVALID');
    expect(line({ status: 'present', checkOut: '15:00' })).toBe('TIME_INVALID');
    expect(line({ status: 'present', checkIn: '15:00', checkOut: '14:00' })).toBe('TIME_INVALID');
    expect(line({ status: 'present', checkIn: '7:20' })).toBe('TIME_INVALID');
    expect(line({ status: 'sick' as never })).toBe('STATUS_INVALID');
  });

  it('summarises a period', () => {
    const rows: RecordRow[] = [
      { staffMemberId: 'a', day: '2026-12-07', status: 'present', checkIn: '07:20', checkOut: '15:30' },
      { staffMemberId: 'a', day: '2026-12-08', status: 'late', checkIn: '07:50', checkOut: '15:30' },
      { staffMemberId: 'a', day: '2026-12-09', status: 'absent', checkIn: null, checkOut: null },
      { staffMemberId: 'a', day: '2026-12-10', status: 'leave', checkIn: null, checkOut: null },
      { staffMemberId: 'b', day: '2026-12-07', status: 'present', checkIn: '07:00', checkOut: null },
    ];
    expect(summarise('a', rows)).toEqual({
      staffMemberId: 'a',
      recorded: 4,
      present: 1,
      late: 1,
      absent: 1,
      excused: 0,
      leave: 1,
      punctuality: 50,
      attendance: 66.7,
      averageCheckIn: '07:35',
      averageMinutes: 475,
    });
    expect(summarise('c', rows)).toMatchObject({ recorded: 0, punctuality: null, attendance: null, averageCheckIn: null });
  });
});
