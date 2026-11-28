// PVE::Auth::Plugin::verify_username accepts Unicode user parts (except whitespace,
// colon and slash), but keeps realm names in an ASCII format. Reads use that grammar;
// token write tools retain the narrower validator they accepted before this feature.
export const ASCII_TOKEN_USERID_RE = /^[\w.+-]+@[\w.-]+$/;
export const PVE_USERID_RE = /^[^\s:/]+@[A-Za-z][A-Za-z0-9._-]+$/u;
const PVE_REALM_RE = /^[A-Za-z][A-Za-z0-9._-]+$/;
const PVE_GROUP_ID_RE = /^[A-Za-z0-9._-]+$/;

export function isValidAsciiTokenUserid(userid: string): boolean {
  return ASCII_TOKEN_USERID_RE.test(userid);
}

export function isValidPveUserid(userid: string): boolean {
  const length = Array.from(userid).length;
  return length >= 3 && length <= 64 && PVE_USERID_RE.test(userid);
}

export function isValidPveRealm(realm: string): boolean {
  return realm.length <= 32 && PVE_REALM_RE.test(realm);
}

export function isValidPveGroupId(groupid: string): boolean {
  return PVE_GROUP_ID_RE.test(groupid);
}
