import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const { username, password, action, taskId } = await req.json();
    if (typeof username !== "string" || typeof password !== "string" ||
        !username.trim() || !password) {
      return json({ error: "Admin credentials are required." }, 401);
    }

    const url = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !serviceKey) return json({ error: "Admin function is not configured." }, 500);

    // This function is the only place the service-role key is used.
    const db = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // The existing admin table is the source of truth for admin credentials.
    const { data: admin, error: authError } = await db
      .from("admins")
      .select("username")
      .eq("username", username.trim())
      .eq("password", password)
      .maybeSingle();

    if (authError) {
      console.error("Admin credential lookup failed:", authError.message);
      return json({ error: "Unable to verify administrator." }, 500);
    }
    if (!admin) return json({ error: "Invalid administrator credentials." }, 401);

    if (action === "list") {
      const tasks: Record<string, unknown>[] = [];
      const pageSize = 500;
      for (let offset = 0; ; offset += pageSize) {
        const { data, error } = await db.from("tasks")
          .select("*")
          .order("created_at", { ascending: false })
          .range(offset, offset + pageSize - 1);
        if (error) {
          console.error("Admin task read failed:", error.message);
          return json({ error: "Could not load tasks." }, 500);
        }
        tasks.push(...(data || []));
        if (!data || data.length < pageSize) break;
      }
      return json({ tasks });
    }

    if (action === "approve") {
      if (taskId === undefined || taskId === null) return json({ error: "Task ID is required." }, 400);
      const { error } = await db.rpc("approve_task", { task_id: Number(taskId) });
      if (error) {
        console.error("Task approval failed:", error.message);
        return json({ error: "Task approval failed." }, 500);
      }
      return json({ success: true });
    }

    if (action === "delete") {
      if (taskId === undefined || taskId === null) return json({ error: "Task ID is required." }, 400);
      const { error } = await db.from("tasks").delete().eq("id", taskId);
      if (error) {
        console.error("Task deletion failed:", error.message);
        return json({ error: "Task deletion failed." }, 500);
      }
      return json({ success: true });
    }

    return json({ error: "Unknown action." }, 400);
  } catch (error) {
    console.error("Admin function error:", error instanceof Error ? error.message : "Unknown error");
    return json({ error: "Request could not be completed." }, 500);
  }
});
