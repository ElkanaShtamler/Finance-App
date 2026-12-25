import {
  ArrowLeftRight,
  Building2,
  Bus,
  Car,
  CreditCard,
  Dumbbell,
  Flame,
  GraduationCap,
  HeartPulse,
  Monitor,
  PiggyBank,
  Pill,
  Receipt,
  Shirt,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Smartphone,
  Ticket,
  TrendingUp,
  Utensils,
  Zap,
} from 'lucide-react';

const ICONS = {
  הכנסות: TrendingUp,
  סופר: ShoppingCart,
  'אוכל בחוץ': Utensils,
  רכב: Car,
  'תחבורה ציבורית': Bus,
  פנאי: Ticket,
  'ביגוד והנעלה': Shirt,
  בריאות: HeartPulse,
  פארמה: Pill,
  ספורט: Dumbbell,
  חינוך: GraduationCap,
  'הוצאות קבועות': Receipt,
  ביטוח: ShieldCheck,
  תקשורת: Smartphone,
  דיגיטל: Monitor,
  חשמל: Zap,
  גז: Flame,
  'ועד בית': Building2,
  תשלומים: CreditCard,
  העברות: ArrowLeftRight,
  'חסכון חד פעמי': PiggyBank,
  'לא תזרימי': ArrowLeftRight,
};

export default function CategoryIcon({ category }) {
  const Icon = ICONS[category] || ShoppingBag;
  return (
    <span className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-soft text-brand">
      <Icon className="size-5" aria-hidden />
    </span>
  );
}
