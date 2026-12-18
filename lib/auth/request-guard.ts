import { NextResponse } from "next/server";

const EXTRA_HOSTS = ["www.makerbr.kr", "makerbr.kr", "localhost:3000", "127.0.0.1:3000"];

function allowedHosts(request: Request) {
  const hosts = new Set(EXTRA_HOSTS);
  const requestHost = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (requestHost) hosts.add(requestHost.split(",")[0].trim());
  const site = process.env.NEXT_PUBLIC_SITE_URL;
  if (site) {
    try {
      hosts.add(new URL(site).host);
    } catch {
      // 주소 형식이 아니면 무시합니다.
    }
  }
  return hosts;
}

/** 쿠키를 가진 변경 요청이 다른 사이트에서 오는지 확인합니다. */
export function rejectCrossSite(request: Request) {
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(request.method)) return null;
  if (request.headers.get("sec-fetch-site") === "cross-site") {
    return NextResponse.json({ error: "허용되지 않은 요청입니다." }, { status: 403 });
  }

  const origin = request.headers.get("origin");
  if (!origin) return null;

  let host = "";
  try {
    host = new URL(origin).host;
  } catch {
    return NextResponse.json({ error: "허용되지 않은 요청입니다." }, { status: 403 });
  }
  if (!allowedHosts(request).has(host)) {
    return NextResponse.json({ error: "허용되지 않은 요청입니다." }, { status: 403 });
  }
  return null;
}
