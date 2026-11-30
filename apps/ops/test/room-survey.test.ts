// The field wizard's rooms step (inspection-reports.md §2, Q4): what a room needs before the
// survey can be queued, the survey as queued (figures as typed, R2), and the area shown for
// display only.
import { describe, expect, it } from 'vitest';
import {
  areaText,
  checkSurvey,
  conditionsText,
  dimensionOk,
  emptyRoom,
  figuresText,
  queuedSurvey,
  roomPhoto,
  roomProblems,
  roomsToFix,
  type RoomDraft,
} from '../src/lib/room-survey';

const kitchen = (over: Partial<RoomDraft> = {}): RoomDraft => ({
  ...emptyRoom('r1'),
  name: 'Kitchen',
  lengthText: '12',
  widthText: '10.5',
  heightText: '9',
  photoIds: ['p1', 'p2'],
  ...over,
});

describe('a figure in the survey', () => {
  it('takes up to three digits and two decimals above zero', () => {
    // Arrange
    const good = ['12', '10.5', '999.99', '0.5'];
    const bad = ['', '0', '0.00', '1000', '12.345', '-3', '12,5', '1e2', ' 12'];

    // Act / Assert
    for (const text of good) expect(dimensionOk(text)).toBe(true);
    for (const text of bad) expect(dimensionOk(text)).toBe(false);
  });
});

describe('a room on the rooms step', () => {
  it('has nothing to fix when named, measured and photographed twice', () => {
    expect(roomProblems(kitchen())).toEqual({});
  });

  it('starts empty and says what each field still needs', () => {
    // Arrange
    const room = emptyRoom('r1');

    // Act
    const problems = roomProblems(room);

    // Assert
    expect(problems.name).toMatch(/Name the room/);
    expect(problems.lengthText).toBe('Enter the length.');
    expect(problems.widthText).toBe('Enter the width.');
    expect(problems.heightText).toBe('Enter the height.');
    expect(problems.photos).toBe('Take at least 2 photos of the room (0 taken).');
    expect(problems.note).toBeUndefined();
  });

  it('refuses a figure that is not one, a long name, too many photos and a long note', () => {
    // Arrange
    const room = kitchen({
      name: 'x'.repeat(61),
      lengthText: '12.345',
      widthText: '0',
      photoIds: ['a', 'b', 'c', 'd', 'e'],
      note: 'n'.repeat(1001),
    });

    // Act
    const problems = roomProblems(room);

    // Assert
    expect(problems.name).toBe('Keep the name to 60 characters.');
    expect(problems.lengthText).toMatch(/at most two decimals/);
    expect(problems.widthText).toMatch(/above 0/);
    expect(problems.heightText).toBeUndefined();
    expect(problems.photos).toBe('Keep at most 4 photos of the room.');
    expect(problems.note).toBe('Keep the note to 1,000 characters.');
  });
});

describe('leaving the rooms step', () => {
  it('needs at least one room', () => {
    expect(checkSurvey([])).toEqual({ ok: false, list: 'Add at least one room.', rooms: [] });
  });

  it('needs at most twenty rooms', () => {
    // Arrange
    const rooms = Array.from({ length: 21 }, (_, i) => kitchen({ key: `r${i}` }));

    // Act
    const check = checkSurvey(rooms);

    // Assert
    expect(check.ok).toBe(false);
    expect(check.list).toBe('A survey has at most 20 rooms.');
  });

  it('counts the rooms that still need something', () => {
    // Arrange
    const rooms = [kitchen(), kitchen({ key: 'r2', name: '' }), kitchen({ key: 'r3' })];

    // Act
    const check = checkSurvey(rooms);

    // Assert
    expect(check.ok).toBe(false);
    expect(check.list).toBeNull();
    expect(roomsToFix(check)).toBe(1);
    expect(checkSurvey([kitchen()]).ok).toBe(true);
  });
});

describe('the survey as queued', () => {
  it('keeps the figures as typed, trims words and leaves an empty note out', () => {
    // Arrange
    const rooms = [
      kitchen({ name: '  Kitchen ', lengthText: '12.50', damp: true }),
      kitchen({ key: 'r2', name: 'Bedroom 2', note: '  Hairline crack by the window. ' }),
    ];

    // Act
    const survey = queuedSurvey('ft', rooms);

    // Assert
    expect(survey).toEqual({
      unit: 'ft',
      rooms: [
        {
          name: 'Kitchen',
          lengthText: '12.50',
          widthText: '10.5',
          heightText: '9',
          damp: true,
          cracks: false,
          levelling: false,
          photos: ['p1', 'p2'],
        },
        {
          name: 'Bedroom 2',
          lengthText: '12',
          widthText: '10.5',
          heightText: '9',
          damp: false,
          cracks: false,
          levelling: false,
          photos: ['p1', 'p2'],
          note: 'Hairline crack by the window.',
        },
      ],
    });
  });

  it('queues a room photo under its room, never a checklist item', () => {
    // Arrange
    const file = new File(['x'], 'k1.jpg', { type: 'image/jpeg' });

    // Act
    const photo = roomPhoto('r1', 'p1', file);

    // Assert
    expect(photo).toEqual({
      localId: 'p1',
      itemKey: 'room:r1',
      kind: 'photo',
      name: 'k1.jpg',
      type: 'image/jpeg',
      size: 1,
      blob: file,
    });
  });
});

describe('what the screens show of a room', () => {
  it('works out the area in the chosen unit, exactly, for display only', () => {
    expect(areaText('12', '10.5', 'ft')).toBe('126 sq ft');
    expect(areaText('3.33', '3.33', 'm')).toBe('11.09 sq m');
    expect(areaText('0.1', '0.2', 'm')).toBe('0.02 sq m');
    // Half up in whole numbers, as the PDF and the customer's page (a float gives 0.04).
    expect(areaText('0.15', '0.3', 'm')).toBe('0.05 sq m');
    expect(areaText('12', '', 'ft')).toBeNull();
  });

  it('shows the figures as typed and the conditions in words', () => {
    expect(figuresText({ lengthText: '12.50', widthText: '10', heightText: '9' }, 'ft')).toBe(
      '12.50 × 10 × 9 ft',
    );
    expect(conditionsText({ damp: true, cracks: false, levelling: true })).toBe(
      'Damp, Needs levelling',
    );
    expect(conditionsText({ damp: false, cracks: false, levelling: false })).toBe('None noted');
  });
});
