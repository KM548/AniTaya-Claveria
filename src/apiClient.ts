import networkConfig from "../network.config.json";

export function apiUrl(path: string): string {
  const baseUrl = (import.meta.env.VITE_API_BASE_URL || networkConfig.api.baseUrl).trim().replace(/\/+$/, "");
  if (!path.startsWith("/")) path = `/${path}`;
  return baseUrl ? `${baseUrl}${path}` : path;
}

export async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !(options.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(apiUrl(path), {
    ...options,
    headers,
    credentials: "include",
  });
  const data = await response.json().catch(() => ({})) as T & { error?: string };

  if (!response.ok) {
    if (response.status === 405) {
      throw new Error("The API server is not configured for this website. Set VITE_API_BASE_URL to your deployed HTTPS API.");
    }
    throw new Error(data.error || `Request failed (${response.status}).`);
  }
  return data;
}
