/** As a native app has it: a sign-in answers with its own credential. */
export const fetch: typeof globalThis.fetch = async (...args) => {
  const response = await globalThis.fetch(...args);
  if (!/\/auth\/sign-(in|up)\//.test(String(args[0]))) return response;
  return new Response(await response.text(), {
    status: response.status,
    headers: { "content-type": "application/json", "set-auth-token": "design" },
  });
};
