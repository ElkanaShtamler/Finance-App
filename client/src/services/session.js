async function post(path, body = {}) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || 'server_unavailable');
  }
}

export const signIn = (password) => post('/api/login', { password });
export const signOut = () => post('/api/logout');
