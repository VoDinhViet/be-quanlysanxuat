import { PaymentTerm } from '../database/schemas/index.js';

export const PAYMENT_TERM_LABELS: Record<PaymentTerm, string> = {
  [PaymentTerm.IMMEDIATE]: 'Thanh toán ngay',
  [PaymentTerm.NET_15]: 'Net 15 ngày',
  [PaymentTerm.NET_30]: 'Net 30 ngày',
  [PaymentTerm.NET_60]: 'Net 60 ngày',
  [PaymentTerm.NET_90]: 'Net 90 ngày',
};

export const ORDER_PAYMENT_TERM_LABELS: Record<PaymentTerm, string> = {
  [PaymentTerm.IMMEDIATE]: 'TT ngay',
  [PaymentTerm.NET_15]: 'TT 15 ngày',
  [PaymentTerm.NET_30]: 'TT 30 ngày',
  [PaymentTerm.NET_60]: 'TT 60 ngày',
  [PaymentTerm.NET_90]: 'TT 90 ngày',
};
