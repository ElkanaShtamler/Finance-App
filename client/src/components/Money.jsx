import { formatMoney } from '../utils/format';

export default function Money({ value, cents, sign, className = '' }) {
  return (
    <bdi dir="ltr" className={`tabular-nums whitespace-nowrap ${className}`}>
      {formatMoney(value, { cents, sign })}
    </bdi>
  );
}
