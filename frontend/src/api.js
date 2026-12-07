const API_URL = import.meta.env.VITE_API_URL ?? "";

async function request(path, options = {}) {
  const response = await fetch(`${API_URL}${path}`, options);
  const contentType = response.headers.get("content-type") || "";

  const data = contentType.includes("application/json")
    ? await response.json()
    : await response.text();

  if (!response.ok) {
    const message = typeof data === "object" ? data.error || "Request failed" : data;
    throw new Error(message);
  }

  return data;
}

export const apiConfig = {
  apiUrl: API_URL
};

export const api = {
  health: () => request("/api/health"),
  stats: () => request("/api/stats"),
  users: () => request("/api/users"),
  register: (payload) =>
    request("/api/register", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload)
    }),
  // encodeURIComponent: the id can only ever be one path segment ("../admin" becomes
  // "..%2Fadmin"), so a value can never redirect the call to another endpoint
  deleteUser: (id) =>
    request(`/api/users/${encodeURIComponent(id)}`, {
      method: "DELETE"
    })
};
