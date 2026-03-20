const requiredKeys = {
  NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
};

export function validateEnv() {
  const missing = Object.entries(requiredKeys)
    .filter(([, value]) => !value)
    .map(([key]) => key);

  if (missing.length > 0) {
    throw new Error(`Missing required env keys: ${missing.join(", ")}`);
  }
}

export function getMapTilerKey() {
  return process.env.NEXT_PUBLIC_MAPTILER_API_KEY || "QHhOxu37VJmLMETu5lwM";
}
