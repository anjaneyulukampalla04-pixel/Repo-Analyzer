export async function routeGateway(req) {
  const auth = await fetch('https://auth.internal/verify');
  const billing = await fetch('https://billing.internal/status');
  return { auth, billing };
}
