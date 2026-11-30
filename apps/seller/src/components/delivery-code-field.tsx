// The buyer's delivery code on a supplier's own delivery (docs/design/own-delivery.md D2, §6,
// FG-14): the driver or the seller types the six digits the buyer's site gives them. Left empty,
// the buyer's policy decides: photos prove the delivery, or the code is asked for.
import { FIELD, HINT, HUB_CONTROL, cn } from './ds';

export function DeliveryCodeField() {
  return (
    <label className={cn(FIELD, 'w-full sm:max-w-xs')}>
      <span>The buyer’s delivery code</span>
      <input
        name="deliveryCode"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="\d{6}"
        maxLength={6}
        className={HUB_CONTROL}
      />
      <span className={HINT}>
        Six digits the buyer’s site gives the driver. Five wrong entries lock it.
      </span>
    </label>
  );
}
