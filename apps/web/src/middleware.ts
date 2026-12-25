import { NextRequest, NextResponse } from "next/server";
import { problemResponse } from "@/lib/api-v1/policy";
import { isWrongV1Method } from "@/lib/api-v1/route-methods";
import { legacyRedirectTarget, platformHostSet } from "@/lib/platform-hosts";
import { hostKind, robotsHeaderFor } from "@/lib/seo-policy";
import { supportModeBlocks } from "@/lib/support-mode-policy";

const SUPPORT_COOKIE="bw_support";

// X-Robots-Tag keeps signed-in areas, token links, community (tenant) pages
// other than the landing page, and all of staging out of search results.
function withRobotsHeader(response:NextResponse,host:string,pathname:string){
  const value=robotsHeaderFor({kind:hostKind(host,platformHostSet(process.env.PLATFORM_HOSTNAMES)),staging:String(process.env.NEXT_PUBLIC_ENVIRONMENT||"").trim().toLowerCase()==="staging",pathname});
  if(value)response.headers.set("X-Robots-Tag",value);
  return response;
}

export function middleware(request:NextRequest){
  // Old harrisonward.* hosts send page visits to bandwagon.club (permanent).
  const host=(request.headers.get("x-forwarded-host")||request.headers.get("host")||"").split(",")[0].trim();
  const pathname=request.nextUrl.pathname;
  const moved=legacyRedirectTarget({host,pathname,search:request.nextUrl.search,method:request.method});
  if(moved)return NextResponse.redirect(moved,308);
  // Next answers a method a route doesn't have with an empty 405, and never tries the v1 catch-all for it.
  if(isWrongV1Method(request.method,pathname))return problemResponse("bad_request","That can't be done at this address.");
  const supportToken=request.cookies.get(SUPPORT_COOKIE)?.value;
  if(!supportToken||!supportModeBlocks({method:request.method,pathname}))return withRobotsHeader(NextResponse.next(),host,pathname);
  if(pathname.startsWith('/api/')){
    return NextResponse.json({error:"Support Mode is read-only. End Support Mode before making changes."},{status:403,headers:{"x-bandwagon-support-mode":"read-only","X-Robots-Tag":"noindex, nofollow"}});
  }
  return new NextResponse("Support Mode is read-only. End Support Mode before making changes.",{status:403,headers:{"content-type":"text/plain; charset=utf-8","x-bandwagon-support-mode":"read-only","X-Robots-Tag":"noindex, nofollow"}});
}

export const config={matcher:["/((?!_next/static|_next/image|favicon.ico|icons/|social/).*)"]};
