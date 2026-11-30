// The board a visualiser save goes to (room-visualiser.md §1, own-photo-visualiser.md R5): one of
// the customer's boards, or a new one by name; with no board yet, the save makes one.
import { CONTROL, FIELD, HINT } from '../ds/styles';
import { translator, type Locale } from '../../i18n/catalogue';
import { discoverBoards } from '../../i18n/messages/discover-boards';
import type { BoardChoice } from './save-to-board';

export function BoardFields({
  boards,
  prefix,
  locale,
}: {
  boards: readonly BoardChoice[];
  prefix: string;
  locale: Locale;
}) {
  const t = translator(locale, discoverBoards);
  if (boards.length === 0) {
    return (
      <>
        <input type="hidden" name="boardId" value="new" />
        <div className={`${FIELD} flex-[1_1_12rem]`}>
          <label htmlFor={`${prefix}-board-name`}>{t('newBoardName')}</label>
          <input
            id={`${prefix}-board-name`}
            name="name"
            maxLength={60}
            placeholder={t('livingPlaceholder')}
            className={CONTROL}
          />
        </div>
      </>
    );
  }
  // Labels by id, not wrapped: a wrapped select's name would also carry its chosen board.
  return (
    <>
      <div className={`${FIELD} flex-[1_1_12rem]`}>
        <label htmlFor={`${prefix}-board`}>{t('board')}</label>
        <select
          id={`${prefix}-board`}
          name="boardId"
          defaultValue={boards[0]!.id}
          className={CONTROL}
        >
          {boards.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name} ({b.itemCount})
            </option>
          ))}
          <option value="new">{t('newBoardOption')}</option>
        </select>
      </div>
      <div className={`${FIELD} flex-[1_1_12rem]`}>
        <label htmlFor={`${prefix}-board-name`}>
          {t('newBoardName')} <span className={HINT}>{t('forNewBoard')}</span>
        </label>
        <input
          id={`${prefix}-board-name`}
          name="name"
          maxLength={60}
          placeholder={t('livingPlaceholder')}
          className={CONTROL}
        />
      </div>
    </>
  );
}
