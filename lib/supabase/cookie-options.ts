/** 로그인 세션 쿠키. 갱신 토큰을 7일 동안 유지하고, 운영 환경에서는 HTTPS에서만 전송합니다. */
export const supabaseCookieOptions = {
  path: "/",
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  maxAge: 60 * 60 * 24 * 7,
};
