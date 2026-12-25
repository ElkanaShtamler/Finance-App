async function post(path, body) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.ok) {
    throw new Error(data?.error || 'server_unavailable');
  }
  return data;
}

/** wholeMerchant also changes the merchant's other expenses, and those still to come. */
export const changeCategory = (row, newCategory, wholeMerchant) =>
  post('/api/rules/change-category', {
    bankTransactionId: row.bankTransactionId,
    newCategory,
    wholeMerchant,
  });

export const splitTransaction = (row, splits) =>
  post('/api/transactions/split', { bankTransactionId: row.bankTransactionId, splits });
