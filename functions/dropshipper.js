export function onRequestGet({ request }) {
  return Response.redirect(new URL('/dropshipper.html', request.url), 302);
}
