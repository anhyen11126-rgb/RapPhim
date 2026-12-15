export const customerSessionFields = '+sessionVersion +retainedSessionId';
export const sessionVersion = account => account.sessionVersion ?? 0;
export const isCustomerRole = role => ['CUSTOMER', 'VIP'].includes(role);

export function isCurrentCustomerSession(identity, account) {
  return (identity.sv ?? 0) === sessionVersion(account) ||
    Boolean(identity.jti && identity.jti === account.retainedSessionId);
}

export function matchCustomerSession(identity) {
  const version = identity.sv ?? 0;
  return { $or: [
    { sessionVersion: version },
    ...(version === 0 ? [{ sessionVersion: { $exists: false } }] : []),
    ...(identity.jti ? [{ retainedSessionId: identity.jti }] : []),
  ] };
}

export function matchSessionVersion(version) {
  return version === 0
    ? { $or: [{ sessionVersion: 0 }, { sessionVersion: { $exists: false } }] }
    : { sessionVersion: version };
}
