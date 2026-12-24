// Creates the login account, or sets a new password, for a person who holds a one-time access code.
import { createClient } from "npm:@supabase/supabase-js@2.120.0";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply(405, { error: "Not allowed." });
  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return reply(400, { error: "Bad request." }); }
  const code = String(b.code ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const email = String(b.email ?? "").trim().toLowerCase();
  const password = String(b.password ?? "");
  if (code.length < 16 || code.length > 64) return reply(400, { error: "That access code is not right." });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return reply(400, { error: "Enter a valid email address." });
  if (password.length < 10 || password.length > 72) return reply(400, { error: "The password must be 10 to 72 characters." });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code)))).map((x) => x.toString(16).padStart(2, "0")).join("");
  const now = new Date().toISOString();
  const { data: claimed, error: e1 } = await db.from("apex_access_codes").update({ used_at: now }).eq("code_hash", hash).is("used_at", null).gt("expires_at", now).select("code_hash");
  if (e1) return reply(500, { error: "Something went wrong. Try again." });
  if (!claimed?.length) return reply(403, { error: "That access code is not right, or it was already used." });
  const release = () => db.from("apex_access_codes").update({ used_at: null }).eq("code_hash", hash);
  let id: string | undefined;
  for (let page = 1; page < 50 && !id; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
    if (error) { await release(); return reply(500, { error: "Something went wrong. Try again." }); }
    id = data.users.find((u) => u.email?.toLowerCase() === email)?.id;
    if (data.users.length < 200) break;
  }
  const { data, error } = id
    ? await db.auth.admin.updateUserById(id, { password, email_confirm: true })
    : await db.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !data.user) { await release(); return reply(400, { error: error?.message ?? "The account could not be made." }); }
  const { error: e2 } = await db.from("apex_members").upsert({ user_id: data.user.id });
  if (e2) { await release(); return reply(500, { error: "Something went wrong. Try again." }); }
  return reply(200, { ok: true });
});
