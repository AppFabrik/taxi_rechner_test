import "jsr:@supabase/functions-js/edge-runtime.d.ts";
const ORIGIN = "https://appfabrik.github.io";
Deno.serve((req: Request) => {
  const origin=req.headers.get("origin");
  if(req.method==="OPTIONS"){
    if(origin!==ORIGIN)return new Response(null,{status:403});
    return new Response(null,{status:204,headers:{
      "Access-Control-Allow-Origin":ORIGIN,
      "Access-Control-Allow-Methods":"POST, OPTIONS",
      "Access-Control-Allow-Headers":"content-type",
      "Vary":"Origin"
    }});
  }
  const headers=new Headers({"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","Vary":"Origin"});
  if(origin===ORIGIN)headers.set("Access-Control-Allow-Origin",ORIGIN);
  return new Response(JSON.stringify({error:"Dieser frühere Bewerbungseingang wurde abgeschaltet."}),{status:410,headers});
});