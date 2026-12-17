import "server-only";
import { adminClient } from "@/lib/supabase/admin";
import { serverEnv } from "@/lib/env";
import { passkeyConfig, type PasskeyConfig, type PasskeyDeps } from "@/lib/staff-passkeys";

/** The real wiring (service-role database client, configuration, server-only pepper). Kept in one place so page and action code never touch secrets. */
export function passkeyDeps(): PasskeyDeps {
  const env = serverEnv();
  return { rpc: (fn, args) => adminClient().rpc(fn, args), config: passkeyConfig(env), pepper: env.PIN_PEPPER };
}

export function passkeyConfigNow(): PasskeyConfig {
  return passkeyConfig(serverEnv());
}
