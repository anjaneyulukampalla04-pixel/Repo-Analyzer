import { sendStripeCharge } from '../clients/stripeClient.js';

export async function chargeCustomer(amount) {
  return sendStripeCharge(amount);
}
