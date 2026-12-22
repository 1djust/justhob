if (process.env.NODE_ENV === "production") {
  throw new Error("CRITICAL: Cannot run test scripts in production!");
}

const { createClient } = require("@supabase/supabase-js");

const supabaseUrl = process.env.SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!supabaseUrl || !serviceRoleKey) {
  throw new Error(
    "Missing required SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY environment variables.",
  );
}

const supabase = createClient(supabaseUrl, serviceRoleKey);

async function main() {
  const { data, error } = await supabase.auth.admin.listUsers();
  if (error) {
    throw error;
  }
  const managerEmail = (process.env.MANAGER_EMAIL || "").toLowerCase().trim();
  for (const u of data.users) {
    const m = u.user_metadata || {};
    if (managerEmail && u.email?.toLowerCase().trim() === managerEmail) {
      console.log("SKIP manager:", u.email);
      continue;
    }
    console.log(
      "Updating:",
      u.email,
      "| current mustChangePassword:",
      m.mustChangePassword,
    );
    const { error: updateErr } = await supabase.auth.admin.updateUserById(
      u.id,
      {
        user_metadata: { ...m, mustChangePassword: true },
      },
    );
    console.log(updateErr ? "ERROR: " + updateErr.message : "OK");
  }
  console.log("DONE - all non-manager users now have mustChangePassword=true");
}
main();
