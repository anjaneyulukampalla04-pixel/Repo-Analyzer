import { computeInvoice } from './invoiceService.js';

export function handleBilling(orderId) {
  return computeInvoice(orderId);
}
