async function post(path, body) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  // Without the rules server, the site itself answers with a page instead of JSON
  const isJson = response.headers.get('content-type')?.includes('application/json');
  const data = isJson ? await response.json() : null;
  if (!response.ok || !data?.ok) {
    throw new Error(data?.error || 'server_unavailable');
  }
  return data;
}

export const changeCategory = (row, newCategory) =>
  post('/api/rules/change-category', {
    bankTransactionId: row.bankTransactionId,
    newCategory,
    vendorPattern: row.description,
  });

export const splitTransaction = (row, splits) =>
  post('/api/transactions/split', { bankTransactionId: row.bankTransactionId, splits });
