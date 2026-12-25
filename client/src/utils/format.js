const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const exact = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
const dayMonth = new Intl.DateTimeFormat('he-IL', { day: 'numeric', month: 'numeric' });
const fullDay = new Intl.DateTimeFormat('he-IL', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
});

/** "-₪1,234". Render inside <Money>, which keeps it left-to-right in Hebrew text. */
export function formatMoney(value, { cents = false, sign = false } = {}) {
  const number = Number(value) || 0;
  const digits = (cents ? exact : whole).format(Math.abs(number));
  if (digits === '0') return '₪0';
  if (number < 0) return `-₪${digits}`;
  return `${sign ? '+' : ''}₪${digits}`;
}

/** The catch-all category shares its name with the whole variable section. */
export const categoryLabel = (name) => (name === 'הוצאות משתנות' ? 'שאר ההוצאות' : name);

export const formatDay = (date) => dayMonth.format(date);
export const formatFullDay = (date) => fullDay.format(date);
