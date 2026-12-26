import "server-only";
import { cookies } from "next/headers";
import { ROLE_COOKIE, type Role } from "./roles";
import { LOCAL_SESSION_COOKIE, createSessionToken, readSessionToken, sessionTtlFor } from "./sessionToken";

export { LOCAL_SESSION_COOKIE, createSessionToken, readSessionToken };

export async function setLocalSessionCookie(externalId: string, role?: Role, extraRoles?: readonly Role[]) {
  const cookieStore = await cookies();
  const token = createSessionToken(externalId, role, Date.now(), { extraRoles });
  // Umur cookie mengikuti token: role selain Super Admin berhenti di akhir jam kerja.
  const exp = readSessionToken(token)?.exp;
  const ttl = exp ? Math.max(60, exp - Math.floor(Date.now() / 1000)) : sessionTtlFor(role);
  cookieStore.set(LOCAL_SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: ttl
  });
  if (role) {
    cookieStore.set(ROLE_COOKIE, role, {
      httpOnly: false,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: ttl
    });
  }
  cookieStore.set("aneka_jaya_erp_token", `local-session-${externalId}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: ttl
  });
}

export async function clearLocalSessionCookie() {
  const cookieStore = await cookies();
  cookieStore.set(LOCAL_SESSION_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0
  });
}
