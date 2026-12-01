import { createHmac, createPublicKey } from 'node:crypto';
import jwt from 'jsonwebtoken';

export const providers = ['google', 'facebook'];

function publicUrl(value) {
  const url = new URL(value);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) ||
      url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('Invalid OAuth origin');
  }
  return url;
}

export function providerConfig(provider) {
  if (!providers.includes(provider)) return null;
  try {
    const api = publicUrl(process.env.SOCIAL_AUTH_API_ORIGIN);
    const frontend = publicUrl(process.env.SOCIAL_AUTH_FRONTEND_ORIGIN);
    const prefix = provider.toUpperCase();
    const clientId = process.env[prefix + '_CLIENT_ID'];
    const clientSecret = process.env[prefix + '_CLIENT_SECRET'];
    const graphVersion = process.env.FACEBOOK_GRAPH_VERSION;
    if (!clientId || !clientSecret || !process.env.JWT_SECRET ||
        (provider === 'facebook' && !/^v\d+\.\d+$/.test(graphVersion || ''))) return null;
    return {
      clientId, clientSecret, graphVersion, frontend: frontend.origin,
      secure: api.protocol === 'https:',
      redirectUri: api.origin + '/api/auth/social/' + provider + '/callback',
    };
  } catch {
    return null;
  }
}

export function authorizationUrl(provider, config, state, challenge, nonce) {
  const google = provider === 'google';
  const url = new URL(google
    ? 'https://accounts.google.com/o/oauth2/v2/auth'
    : 'https://www.facebook.com/' + config.graphVersion + '/dialog/oauth');
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: 'code',
    scope: google ? 'openid email profile' : 'email,public_profile',
    state,
    ...(google && { code_challenge: challenge, code_challenge_method: 'S256', nonce, prompt: 'select_account' }),
  });
  return url.toString();
}

async function json(url, options) {
  const response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error('OAuth provider request failed');
  return response.json();
}

async function googleIdentity(config, code, verifier, nonce) {
  const tokens = await json('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      code, code_verifier: verifier, grant_type: 'authorization_code',
      client_id: config.clientId, client_secret: config.clientSecret, redirect_uri: config.redirectUri,
    }),
  });
  const header = jwt.decode(tokens.id_token, { complete: true })?.header;
  if (header?.alg !== 'RS256' || !header.kid) throw new Error('Invalid Google token header');
  const { keys } = await json('https://www.googleapis.com/oauth2/v3/certs');
  const jwk = keys.find(key => key.kid === header.kid && key.kty === 'RSA');
  if (!jwk) throw new Error('Unknown Google key');
  const claims = jwt.verify(tokens.id_token, createPublicKey({ key: jwk, format: 'jwk' }), {
    algorithms: ['RS256'], audience: config.clientId,
    issuer: ['https://accounts.google.com', 'accounts.google.com'],
  });
  if (!Number.isFinite(claims.exp) || claims.nonce !== nonce ||
      ((Array.isArray(claims.aud) && claims.aud.length > 1 || claims.azp) &&
       claims.azp !== config.clientId)) throw new Error('Invalid Google claims');
  return { subject: claims.sub, email: claims.email_verified === true ? claims.email : undefined, name: claims.name };
}

function graphUrl(config, endpoint, params) {
  const url = new URL('https://graph.facebook.com/' + config.graphVersion + '/' + endpoint);
  url.search = new URLSearchParams(params);
  return url;
}

async function facebookIdentity(config, code) {
  const { access_token: token } = await json(graphUrl(config, 'oauth/access_token', {
    client_id: config.clientId, client_secret: config.clientSecret, redirect_uri: config.redirectUri, code,
  }));
  if (typeof token !== 'string' || !token) throw new Error('Missing Facebook token');
  const { data } = await json(graphUrl(config, 'debug_token', { input_token: token }), {
    headers: { Authorization: 'Bearer ' + config.clientId + '|' + config.clientSecret },
  });
  const now = Date.now() / 1000;
  if (!data?.is_valid || String(data.app_id) !== config.clientId || data.type !== 'USER' ||
      !data.user_id || !Number.isFinite(data.expires_at) || data.expires_at <= now ||
      (data.data_access_expires_at > 0 && data.data_access_expires_at <= now)) {
    throw new Error('Invalid Facebook token');
  }
  const profile = await json(graphUrl(config, 'me', {
    fields: 'id,name,email', appsecret_proof: createHmac('sha256', config.clientSecret).update(token).digest('hex'),
  }), { headers: { Authorization: 'Bearer ' + token } });
  if (profile.id !== data.user_id) throw new Error('Facebook subject mismatch');
  return { subject: profile.id, email: profile.email, name: profile.name };
}

export async function verifiedIdentity(provider, config, code, verifier, nonce) {
  const profile = await (provider === 'google'
    ? googleIdentity(config, code, verifier, nonce)
    : facebookIdentity(config, code));
  if (typeof profile.subject !== 'string' || !profile.subject || profile.subject.length > 255) {
    throw new Error('Invalid provider subject');
  }
  const email = typeof profile.email === 'string' ? profile.email.trim().toLowerCase() : '';
  return {
    subject: profile.subject,
    email: email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : undefined,
    name: typeof profile.name === 'string' ? profile.name.trim().slice(0, 120) : undefined,
  };
}
