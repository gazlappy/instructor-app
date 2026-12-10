// Cloudflare Pages middleware for both sites. A project with SITE_PASSWORD set
// (the instructor app) asks for that password; the pupil site leaves it unset.
// It also sets the cross-origin isolation headers that expo-sqlite needs on web,
// since Pages does not apply public/_headers to responses that pass through Functions.

const ISOLATION_HEADERS = {
  'Cross-Origin-Embedder-Policy': 'credentialless',
  'Cross-Origin-Opener-Policy': 'same-origin',
};

function passwordMatches(request, password) {
  const header = request.headers.get('Authorization') ?? '';
  if (!header.startsWith('Basic ')) return false;
  let decoded;
  try {
    decoded = atob(header.slice(6));
  } catch {
    return false;
  }
  const given = decoded.slice(decoded.indexOf(':') + 1);
  if (given.length !== password.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i++) diff |= given.charCodeAt(i) ^ password.charCodeAt(i);
  return diff === 0;
}

export async function onRequest({ request, env, next }) {
  const password = env.SITE_PASSWORD;
  if (password && !passwordMatches(request, password)) {
    return new Response('Password required', {
      status: 401,
      headers: { 'WWW-Authenticate': 'Basic realm="Instructor Pro", charset="UTF-8"' },
    });
  }
  const response = await next();
  const isolated = new Response(response.body, response);
  for (const [name, value] of Object.entries(ISOLATION_HEADERS)) isolated.headers.set(name, value);
  return isolated;
}
