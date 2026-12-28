const API_URL = import.meta.env.VITE_API_URL || "http://localhost:3000/api";

export async function api(path, { token, ...options } = {}) {
  const response = await fetch(API_URL + path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
      ...options.headers,
    },
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const error = new Error(data.message || "Something went wrong. Please try again.");
    error.status = response.status;
    if (Array.isArray(data.errors)) error.details = data.errors;
    throw error;
  }

  return data;
}
