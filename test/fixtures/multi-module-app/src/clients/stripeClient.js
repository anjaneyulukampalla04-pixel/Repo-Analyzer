import Stripe from 'stripe';

const client = new Stripe('sk_test_placeholder');

export async function sendStripeCharge(amount) {
  return fetch('https://api.stripe.com/v1/charges', { method: 'POST', body: String(amount) });
}
