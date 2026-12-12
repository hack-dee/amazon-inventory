export function onRequestGet({ request, env }) {
  return env.ASSETS.fetch(new URL('/dropshipper/', request.url));
}
