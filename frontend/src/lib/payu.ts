/** PayU hosted checkout: the browser POSTs the signed fields to PayU, which then POSTs back to our return URL. */
export function submitPayuForm(actionUrl: string, fields: Record<string, string>) {
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = actionUrl;
  form.style.display = 'none';
  for (const [name, value] of Object.entries(fields)) {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = name;
    input.value = value;
    form.appendChild(input);
  }
  document.body.appendChild(form);
  form.submit();
}

export function payuReturnUrl(): string {
  return `${window.location.origin}/pay/payu-return`;
}
