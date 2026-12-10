const SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
let current;

export const gmailDeliveryError = (reason, responseCode) =>
  Object.assign(new Error('Gmail OTP delivery failed'), { reason, responseCode });

async function refresh(config) {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
    body: new URLSearchParams({
      client_id: config.clientId, client_secret: config.clientSecret,
      refresh_token: config.refreshToken, grant_type: 'refresh_token',
    }),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw gmailDeliveryError(data?.error === 'invalid_grant' ? 'refresh_invalid_grant' : 'refresh_rejected', response.status);
  }
  const data = await response.json();
  if (data.scope && data.scope.trim() !== SEND_SCOPE) throw gmailDeliveryError('unexpected_scope');
  if (typeof data.access_token !== 'string' || !data.access_token || !Number.isSafeInteger(data.expires_in) || data.expires_in <= 0) {
    throw gmailDeliveryError('invalid_token_response');
  }
  return { value: data.access_token, expiresAt: Date.now() + data.expires_in * 1000 };
}

async function accessToken(state) {
  if (state.token?.expiresAt > Date.now() + 60_000) return state.token;
  state.refreshing ??= refresh(state.config).then(token => (state.token = token)).finally(() => {
    state.refreshing = null;
  });
  return state.refreshing;
}

export async function sendGmailOtp({ email, subject, html, config }) {
  if (!current || ['clientId', 'clientSecret', 'refreshToken'].some(key => current.config[key] !== config[key])) {
    current = { config, token: null, refreshing: null };
  }
  const state = current;
  const token = await accessToken(state);
  const utf8 = value => Buffer.from(value, 'utf8').toString('base64');
  const raw = Buffer.from([
    'From: "D\'AVENOR CINEMA" <' + config.senderEmail + '>',
    'To: ' + email,
    'Subject: =?UTF-8?B?' + utf8(subject) + '?=',
    'MIME-Version: 1.0',
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    ...utf8(html).match(/.{1,76}/g),
    '',
  ].join('\r\n')).toString('base64url');
  const response = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
    headers: { Authorization: 'Bearer ' + token.value, 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw }),
  });
  if (!response.ok) {
    if (response.status === 401 && state.token === token) state.token = null;
    throw gmailDeliveryError('send_rejected', response.status);
  }
  const data = await response.json();
  if (typeof data.id !== 'string' || !data.id.trim()) throw gmailDeliveryError('missing_message_id');
  return { gmailMessageId: data.id };
}
